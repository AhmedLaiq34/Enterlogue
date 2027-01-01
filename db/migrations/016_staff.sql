-- Staff: someone who writes entries and follow-ups, and never posts. Every posting is still approved by an owner:
-- the ledger's own tables keep the owner-only policies of migration 005.

ALTER TABLE public.shop_actors
    DROP CONSTRAINT shop_actors_role_check,
    ADD CONSTRAINT shop_actors_role_check CHECK (role IN ('owner', 'staff', 'viewer'));
ALTER TABLE public.invitations
    DROP CONSTRAINT invitations_role_check,
    ADD CONSTRAINT invitations_role_check CHECK (role IN ('staff', 'viewer'));

CREATE FUNCTION public.qwiklog_actor_can_draft() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.qwiklog_authenticate(current_setting('app.token_hash', true)) a
        WHERE a.shop_id::text = current_setting('app.shop_id', true) AND a.actor_role IN ('owner', 'staff')
    ) OR EXISTS (
        SELECT 1 FROM public.qwiklog_authenticate_session(current_setting('app.session_hash', true)) s
        WHERE s.shop_id::text = current_setting('app.shop_id', true) AND s.actor_role IN ('owner', 'staff')
    )
$$;
REVOKE ALL ON FUNCTION public.qwiklog_actor_can_draft() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.qwiklog_actor_can_draft() TO qwiklog_writer;

DO $$
DECLARE rel text;
BEGIN
    FOREACH rel IN ARRAY ARRAY['ledger_drafts', 'ledger_revisions', 'party_followups', 'leads'] LOOP
        EXECUTE format('ALTER POLICY owner_insert ON public.%I
            WITH CHECK ((SELECT public.qwiklog_actor_can_draft()))', rel);
    END LOOP;
    FOREACH rel IN ARRAY ARRAY['ledger_drafts', 'party_followups', 'leads'] LOOP
        EXECUTE format('ALTER POLICY owner_update ON public.%I USING ((SELECT public.qwiklog_actor_can_draft()))
            WITH CHECK ((SELECT public.qwiklog_actor_can_draft()))', rel);
    END LOOP;
END
$$;

-- An invitation says which of the two it is for.
DROP FUNCTION public.qwiklog_create_invitation(text, text, text, timestamptz);
CREATE FUNCTION public.qwiklog_create_invitation(session_digest text, invite_digest text, invite_label text,
                                                 invite_expires timestamptz, invite_role text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE me record := public.qwiklog_session_owner(session_digest);
DECLARE made uuid;
BEGIN
    INSERT INTO public.invitations (shop_id, code_hash, label, created_by, expires_at, role)
    VALUES (me.shop_id, invite_digest, invite_label, me.user_id, invite_expires, invite_role)
    RETURNING id INTO made;
    RETURN made;
END
$$;

DROP FUNCTION public.qwiklog_invitations(text);
CREATE FUNCTION public.qwiklog_invitations(session_digest text)
RETURNS TABLE (id uuid, label text, created_at timestamptz, expires_at timestamptz, revoked_at timestamptz,
               used_at timestamptz, role text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE me record := public.qwiklog_session_owner(session_digest);
BEGIN
    RETURN QUERY
    SELECT i.id, i.label, i.created_at, i.expires_at, i.revoked_at, i.used_at, i.role
    FROM public.invitations i WHERE i.shop_id = me.shop_id
    ORDER BY i.created_at DESC, i.id;
END
$$;

-- As in 013, but the person gets the invitation's role. A member already in the shop takes the new role, except
-- an owner, who stays one.
CREATE OR REPLACE FUNCTION public.qwiklog_accept_invitation(session_digest text, invite_digest text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE person uuid := public.qwiklog_session_person(session_digest);
DECLARE target uuid;
DECLARE given text;
BEGIN
    UPDATE public.invitations SET used_at = statement_timestamp(), used_by = person
    WHERE code_hash = invite_digest AND used_at IS NULL AND revoked_at IS NULL
      AND expires_at > statement_timestamp()
    RETURNING shop_id, role INTO target, given;
    IF target IS NULL THEN
        RAISE EXCEPTION 'invalid invitation' USING ERRCODE = 'QW404';
    END IF;
    INSERT INTO public.shop_actors (shop_id, actor_id, role) VALUES (target, person, given)
    ON CONFLICT (shop_id, actor_id) DO UPDATE
        SET role = CASE WHEN public.shop_actors.removed_at IS NULL AND public.shop_actors.role = 'owner'
                        THEN 'owner' ELSE given END,
            removed_at = NULL,
            added_at = CASE WHEN public.shop_actors.removed_at IS NULL THEN public.shop_actors.added_at
                            ELSE statement_timestamp() END;
    UPDATE public.user_sessions SET shop_id = target WHERE token_hash = session_digest;
    RETURN target;
END
$$;

REVOKE ALL ON FUNCTION public.qwiklog_create_invitation(text, text, text, timestamptz, text),
    public.qwiklog_invitations(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.qwiklog_create_invitation(text, text, text, timestamptz, text),
    public.qwiklog_invitations(text) TO qwiklog_writer;
