-- Customer records: contact details and credit terms for each party, and a log of follow-ups.
-- Balances stay in the ledger; nothing here holds money owed. The reader and the Ask roles get no grant, so
-- phone numbers, addresses and notes are out of reach of the Ask agent.

CREATE TABLE public.party_profiles (
    shop_id uuid NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
    party_id uuid NOT NULL,
    phone text CHECK (phone ~ '^\+[1-9][0-9]{7,14}$'),
    address text CHECK (length(address) BETWEEN 1 AND 300),
    notes text CHECK (length(notes) BETWEEN 1 AND 2000),
    payment_days integer CHECK (payment_days BETWEEN 0 AND 365),
    credit_limit_paisa bigint CHECK (credit_limit_paisa BETWEEN 0 AND 9007199254740991),
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    updated_by uuid NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    PRIMARY KEY (shop_id, party_id),
    FOREIGN KEY (shop_id, party_id) REFERENCES public.parties(shop_id, id) ON DELETE CASCADE,
    FOREIGN KEY (shop_id, updated_by) REFERENCES public.shop_actors(shop_id, actor_id)
);

CREATE TABLE public.party_followups (
    shop_id uuid NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    party_id uuid NOT NULL,
    kind text NOT NULL CHECK (kind IN ('call', 'visit', 'promise', 'reminder', 'note')),
    note text CHECK (length(note) BETWEEN 1 AND 500),
    due_date date,
    created_by uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    done_at timestamptz,
    done_by uuid,
    PRIMARY KEY (shop_id, id),
    FOREIGN KEY (shop_id, party_id) REFERENCES public.parties(shop_id, id) ON DELETE CASCADE,
    FOREIGN KEY (shop_id, created_by) REFERENCES public.shop_actors(shop_id, actor_id),
    FOREIGN KEY (shop_id, done_by) REFERENCES public.shop_actors(shop_id, actor_id),
    CHECK ((done_at IS NULL) = (done_by IS NULL))
);
CREATE INDEX party_followups_party ON public.party_followups (shop_id, party_id, created_at);
CREATE INDEX party_followups_open ON public.party_followups (shop_id, due_date) WHERE done_at IS NULL;

DO $$
DECLARE rel text;
BEGIN
    FOREACH rel IN ARRAY ARRAY['party_profiles', 'party_followups'] LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', rel);
        EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', rel);
        EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, qwiklog_reader, qwiklog_writer', rel);
        EXECUTE format('CREATE POLICY tenant ON public.%I FOR ALL TO qwiklog_writer
            USING (shop_id = (SELECT public.qwiklog_current_shop()))
            WITH CHECK (shop_id = (SELECT public.qwiklog_current_shop()))', rel);
        EXECUTE format('CREATE POLICY owner_insert ON public.%I AS RESTRICTIVE FOR INSERT TO qwiklog_writer
            WITH CHECK ((SELECT public.qwiklog_actor_can_write()))', rel);
        EXECUTE format('CREATE POLICY owner_update ON public.%I AS RESTRICTIVE FOR UPDATE TO qwiklog_writer
            USING ((SELECT public.qwiklog_actor_can_write()))
            WITH CHECK ((SELECT public.qwiklog_actor_can_write()))', rel);
        EXECUTE format('GRANT SELECT, INSERT ON public.%I TO qwiklog_writer', rel);
    END LOOP;
END
$$;
GRANT UPDATE (phone, address, notes, payment_days, credit_limit_paisa, version, updated_by, updated_at)
    ON public.party_profiles TO qwiklog_writer;
GRANT UPDATE (done_at, done_by) ON public.party_followups TO qwiklog_writer;

-- One spoken message split into its parts is a reading of its own: it has no question and makes no draft itself.
ALTER TABLE public.interpretations
    DROP CONSTRAINT interpretations_workflow_check,
    ADD CONSTRAINT interpretations_workflow_check CHECK (workflow IN ('entry', 'question', 'reply', 'assist')),
    DROP CONSTRAINT interpretations_check,
    ADD CONSTRAINT interpretations_check CHECK ((workflow IN ('entry', 'assist')) = (question_id IS NULL));
