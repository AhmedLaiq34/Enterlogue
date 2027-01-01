-- Keeping a shop's records: products and parties are edited and retired, stock has a level to reorder at,
-- an unwanted draft is discarded, customers are put in groups, and leads are followed until they buy.

-- 1. Products and parties. The unit of a product and the role of a party never change (no grant): posted
-- quantities and balances are in them. A retired record keeps its name, so it is brought back, not made twice.
ALTER TABLE public.products
    ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    ADD COLUMN reorder_level numeric(18, 6) CHECK (reorder_level > 0),
    ADD COLUMN retired_at timestamptz;
ALTER TABLE public.parties
    ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    ADD COLUMN retired_at timestamptz;

-- Every name a record has had, so that a receipt shows the name it was posted under. The first has no start.
CREATE TABLE public.record_names (
    shop_id uuid NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
    record_id uuid NOT NULL,
    since timestamptz NOT NULL,
    name text NOT NULL,
    PRIMARY KEY (shop_id, record_id, since)
);
INSERT INTO public.record_names (shop_id, record_id, since, name)
    SELECT shop_id, id, '-infinity'::timestamptz, name FROM public.products
    UNION ALL SELECT shop_id, id, '-infinity'::timestamptz, name FROM public.parties;

CREATE FUNCTION public.qwiklog_keep_name() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        INSERT INTO public.record_names VALUES (NEW.shop_id, NEW.id, '-infinity', NEW.name);
    ELSIF NEW.name <> OLD.name THEN
        INSERT INTO public.record_names VALUES (NEW.shop_id, NEW.id, clock_timestamp(), NEW.name);
    END IF;
    RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION public.qwiklog_keep_name() FROM PUBLIC;
CREATE TRIGGER products_keep_name AFTER INSERT OR UPDATE ON public.products
    FOR EACH ROW EXECUTE FUNCTION public.qwiklog_keep_name();
CREATE TRIGGER parties_keep_name AFTER INSERT OR UPDATE ON public.parties
    FOR EACH ROW EXECUTE FUNCTION public.qwiklog_keep_name();

-- 2. Leads: people who have not bought yet. A lead that buys names the customer it became.
CREATE TABLE public.leads (
    shop_id uuid NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    name text NOT NULL CHECK (btrim(name) <> '' AND length(name) <= 160),
    phone text CHECK (phone ~ '^\+[1-9][0-9]{7,14}$'),
    wants text CHECK (length(wants) BETWEEN 1 AND 500),
    value_paisa bigint CHECK (value_paisa BETWEEN 0 AND 9007199254740991),
    stage text NOT NULL DEFAULT 'new' CHECK (stage IN ('new', 'contacted', 'quoted', 'won', 'lost')),
    next_date date,
    party_id uuid,
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    created_by uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    updated_by uuid NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    PRIMARY KEY (shop_id, id),
    FOREIGN KEY (shop_id, party_id) REFERENCES public.parties(shop_id, id),
    FOREIGN KEY (shop_id, created_by) REFERENCES public.shop_actors(shop_id, actor_id),
    FOREIGN KEY (shop_id, updated_by) REFERENCES public.shop_actors(shop_id, actor_id),
    CHECK ((stage = 'won') = (party_id IS NOT NULL))
);

DO $$
DECLARE rel text;
BEGIN
    FOREACH rel IN ARRAY ARRAY['record_names', 'leads'] LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', rel);
        EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', rel);
        EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, qwiklog_reader, qwiklog_writer', rel);
        EXECUTE format('CREATE POLICY tenant ON public.%I FOR ALL TO qwiklog_writer
            USING (shop_id = (SELECT public.qwiklog_current_shop()))
            WITH CHECK (shop_id = (SELECT public.qwiklog_current_shop()))', rel);
        EXECUTE format('CREATE POLICY owner_insert ON public.%I AS RESTRICTIVE FOR INSERT TO qwiklog_writer
            WITH CHECK ((SELECT public.qwiklog_actor_can_write()))', rel);
        EXECUTE format('GRANT SELECT, INSERT ON public.%I TO qwiklog_writer', rel);
    END LOOP;
    FOREACH rel IN ARRAY ARRAY['products', 'parties'] LOOP
        EXECUTE format('CREATE POLICY %I ON public.%I FOR UPDATE TO qwiklog_writer
            USING (shop_id = (SELECT public.qwiklog_current_shop()))
            WITH CHECK (shop_id = (SELECT public.qwiklog_current_shop()))', rel || '_update', rel);
    END LOOP;
    FOREACH rel IN ARRAY ARRAY['products', 'parties', 'leads'] LOOP
        EXECUTE format('CREATE POLICY owner_update ON public.%I AS RESTRICTIVE FOR UPDATE TO qwiklog_writer
            USING ((SELECT public.qwiklog_actor_can_write()))
            WITH CHECK ((SELECT public.qwiklog_actor_can_write()))', rel);
    END LOOP;
END
$$;
GRANT UPDATE (name, sale_price_paisa, aliases, reorder_level, version, retired_at) ON public.products TO qwiklog_writer;
GRANT UPDATE (name, aliases, version, retired_at) ON public.parties TO qwiklog_writer;
GRANT UPDATE (name, phone, wants, value_paisa, stage, next_date, party_id, version, updated_by, updated_at)
    ON public.leads TO qwiklog_writer;

-- 3. Groups of customers, such as "dealers".
ALTER TABLE public.party_profiles ADD COLUMN groups text[] NOT NULL DEFAULT '{}' CHECK (cardinality(groups) <= 10);
GRANT UPDATE (groups) ON public.party_profiles TO qwiklog_writer;

-- 4. A draft may be discarded instead of posted. Its words and revisions are kept, and it never comes back.
ALTER TABLE public.ledger_drafts
    DROP CONSTRAINT ledger_drafts_status_check,
    ADD CONSTRAINT ledger_drafts_status_check CHECK (status IN ('draft', 'posted', 'discarded'));
CREATE OR REPLACE FUNCTION public.qwiklog_check_draft_transition() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.status = 'draft' AND NEW.version = 1 THEN RETURN NEW; END IF;
    ELSIF OLD.status = 'draft' THEN
        IF NEW.status = 'draft' AND NEW.version = OLD.version + 1 THEN RETURN NEW; END IF;
        IF NEW.status = 'discarded' AND NEW.version = OLD.version THEN RETURN NEW; END IF;
        IF NEW.status = 'posted' AND NEW.version = OLD.version AND EXISTS (
            SELECT 1 FROM public.ledger_events
            WHERE (shop_id,draft_id,draft_version) = (NEW.shop_id,NEW.id,NEW.version)
        ) THEN RETURN NEW; END IF;
    END IF;
    RAISE EXCEPTION 'Invalid draft version or status transition' USING ERRCODE = '23514';
END
$$;
CREATE INDEX ledger_drafts_open ON public.ledger_drafts (shop_id, created_at) WHERE status = 'draft';
