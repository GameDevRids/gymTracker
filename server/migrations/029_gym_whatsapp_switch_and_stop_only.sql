-- 029: automatic WhatsApp reminders are switched on once per gym, and members are messaged unless
-- they stopped. Replaces the member-tap consent step (migration 026) as the way a member is cleared.
--
-- 1. gym_settings gets who confirmed the switch and when. The switch itself is whatsapp_auto_enabled
--    from migration 027. These three columns can only change through gympulse_set_whatsapp_auto,
--    which the server calls and which checks the caller owns the gym.
-- 2. A member has "stopped" when consent is off AND a withdrawal was recorded (whatsapp_opt_out_at):
--    a STOP reply or the gym marking them "do not message". A member never asked is not stopped.
--    So a STOP from a member who never agreed must now be recorded too: before, the consent function
--    did nothing when the value was already false.
-- 3. The one-tap message log (migration 010) now refuses only stopped members, not members never asked.
-- 4. A STOP reply is final: once a member has replied STOP, nobody at the gym can turn WhatsApp back
--    on for them (the consent function refuses). A "Do not message" set by staff can still be undone.
--
-- Additive: no column or row is dropped, no member's consent state is changed, RLS and gym isolation
-- are as before, and every function stays service_role only.
--
-- Rollback (nothing is lost): run the function bodies of gympulse_set_member_whatsapp_consent from
-- 026, gympulse_track_member_consent from 009 and gympulse_whatsapp_message_requires_consent from
-- 010 again; then
--   DROP TRIGGER IF EXISTS gym_settings_guard_whatsapp_auto ON public.gym_settings;
--   DROP FUNCTION IF EXISTS public.gympulse_guard_whatsapp_auto();
--   DROP FUNCTION IF EXISTS public.gympulse_set_whatsapp_auto(uuid, uuid, boolean);
-- The two new columns can stay (unused) or be dropped with ALTER TABLE ... DROP COLUMN IF EXISTS.
-- Withdrawal events recorded meanwhile stay in member_consent_events (it is append-only).

-- 1a. Who confirmed the gym switch, and when.
ALTER TABLE public.gym_settings
    ADD COLUMN IF NOT EXISTS whatsapp_auto_confirmed_by uuid,
    ADD COLUMN IF NOT EXISTS whatsapp_auto_confirmed_at timestamptz;

-- 1b. The switch and its confirmation change only through gympulse_set_whatsapp_auto.
CREATE OR REPLACE FUNCTION public.gympulse_guard_whatsapp_auto()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF current_setting('gympulse.whatsapp_auto_writer', true) = 'owner_checked' THEN
        RETURN NEW;
    END IF;
    IF TG_OP = 'INSERT' THEN
        IF NEW.whatsapp_auto_enabled OR NEW.whatsapp_auto_confirmed_by IS NOT NULL OR NEW.whatsapp_auto_confirmed_at IS NOT NULL THEN
            RAISE EXCEPTION 'Turn automatic WhatsApp reminders on with gympulse_set_whatsapp_auto.' USING ERRCODE = '42501';
        END IF;
    ELSIF NEW.whatsapp_auto_enabled IS DISTINCT FROM OLD.whatsapp_auto_enabled
        OR NEW.whatsapp_auto_confirmed_by IS DISTINCT FROM OLD.whatsapp_auto_confirmed_by
        OR NEW.whatsapp_auto_confirmed_at IS DISTINCT FROM OLD.whatsapp_auto_confirmed_at THEN
        RAISE EXCEPTION 'Change automatic WhatsApp reminders with gympulse_set_whatsapp_auto.' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.gympulse_guard_whatsapp_auto() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS gym_settings_guard_whatsapp_auto ON public.gym_settings;
CREATE TRIGGER gym_settings_guard_whatsapp_auto
    BEFORE INSERT OR UPDATE ON public.gym_settings
    FOR EACH ROW
    EXECUTE FUNCTION public.gympulse_guard_whatsapp_auto();

-- 1c. On: records who confirmed and when. Off: keeps the last confirmation. Same value: no change.
CREATE OR REPLACE FUNCTION public.gympulse_set_whatsapp_auto(
    p_gym_id uuid,
    p_user_id uuid,
    p_enabled boolean
)
RETURNS TABLE (whatsapp_auto_enabled boolean, whatsapp_auto_confirmed_by uuid, whatsapp_auto_confirmed_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF p_gym_id IS NULL OR p_user_id IS NULL OR p_enabled IS NULL THEN
        RAISE EXCEPTION 'Gym, user and choice are required.' USING ERRCODE = '22004';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM public.gym_users gu
        WHERE gu.gym_id = p_gym_id AND gu.user_id = p_user_id AND gu.role = 'owner'
    ) THEN
        RAISE EXCEPTION 'Only the gym owner can change automatic WhatsApp reminders.' USING ERRCODE = '42501';
    END IF;

    PERFORM set_config('gympulse.whatsapp_auto_writer', 'owner_checked', true);
    INSERT INTO public.gym_settings AS s (gym_id, whatsapp_auto_enabled, whatsapp_auto_confirmed_by, whatsapp_auto_confirmed_at, updated_by, updated_at)
    VALUES (p_gym_id, p_enabled, CASE WHEN p_enabled THEN p_user_id END, CASE WHEN p_enabled THEN now() END, p_user_id, now())
    ON CONFLICT (gym_id) DO UPDATE SET
        whatsapp_auto_enabled = p_enabled,
        whatsapp_auto_confirmed_by = CASE WHEN p_enabled THEN p_user_id ELSE s.whatsapp_auto_confirmed_by END,
        whatsapp_auto_confirmed_at = CASE WHEN p_enabled THEN now() ELSE s.whatsapp_auto_confirmed_at END,
        updated_by = p_user_id,
        updated_at = now()
    WHERE s.whatsapp_auto_enabled IS DISTINCT FROM p_enabled;
    PERFORM set_config('gympulse.whatsapp_auto_writer', '', true);

    RETURN QUERY SELECT s.whatsapp_auto_enabled, s.whatsapp_auto_confirmed_by, s.whatsapp_auto_confirmed_at
        FROM public.gym_settings s WHERE s.gym_id = p_gym_id;
END;
$$;

REVOKE ALL ON FUNCTION public.gympulse_set_whatsapp_auto(uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gympulse_set_whatsapp_auto(uuid, uuid, boolean) TO service_role;

-- 2a. The consent trigger (as in 009), plus: a first withdrawal for a member who never agreed is
--     recorded (opt-out time and a 'withdrawn' event), so STOP sticks for them too.
CREATE OR REPLACE FUNCTION public.gympulse_track_member_consent()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_source text := nullif(current_setting('gympulse.consent_source', true), '');
    v_recorded_by uuid := nullif(current_setting('gympulse.consent_recorded_by', true), '')::uuid;
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.whatsapp_opt_in THEN
            RAISE EXCEPTION 'New members start without WhatsApp consent; record consent separately.' USING ERRCODE = '23514';
        END IF;
        NEW.whatsapp_opt_in_at := NULL;
        NEW.whatsapp_opt_out_at := NULL;
        RETURN NEW;
    END IF;

    IF NEW.whatsapp_opt_in IS NOT DISTINCT FROM OLD.whatsapp_opt_in THEN
        NEW.whatsapp_opt_in_at := OLD.whatsapp_opt_in_at;
        IF v_source IS NOT NULL AND NOT NEW.whatsapp_opt_in AND OLD.whatsapp_opt_out_at IS NULL THEN
            NEW.whatsapp_opt_out_at := now();
            INSERT INTO public.member_consent_events (gym_id, member_id, channel, action, source, recorded_by, created_at)
            VALUES (NEW.gym_id, NEW.id, 'whatsapp', 'withdrawn', v_source, v_recorded_by, now());
        ELSE
            -- The timestamps only change together with the consent itself.
            NEW.whatsapp_opt_out_at := OLD.whatsapp_opt_out_at;
        END IF;
        RETURN NEW;
    END IF;

    IF v_source IS NULL THEN
        RAISE EXCEPTION 'Change WhatsApp consent with gympulse_set_member_whatsapp_consent.' USING ERRCODE = '42501';
    END IF;

    IF NEW.whatsapp_opt_in THEN
        NEW.whatsapp_opt_in_at := now();
        NEW.whatsapp_opt_out_at := OLD.whatsapp_opt_out_at;
    ELSE
        NEW.whatsapp_opt_in_at := OLD.whatsapp_opt_in_at;
        NEW.whatsapp_opt_out_at := now();
    END IF;

    INSERT INTO public.member_consent_events (gym_id, member_id, channel, action, source, recorded_by, created_at)
    VALUES (NEW.gym_id, NEW.id, 'whatsapp', CASE WHEN NEW.whatsapp_opt_in THEN 'granted' ELSE 'withdrawn' END,
        v_source, v_recorded_by, now());
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.gympulse_track_member_consent() FROM PUBLIC, anon, authenticated;

-- 2b. The consent function (as in 026), except "off" for a member never stopped is no longer a no-op,
--     and turning consent back on is refused for a member who ever replied STOP (4).
CREATE OR REPLACE FUNCTION public.gympulse_set_member_whatsapp_consent(
    p_gym_id uuid,
    p_member_id uuid,
    p_opt_in boolean,
    p_source text,
    p_recorded_by uuid
)
RETURNS SETOF public.members
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_member public.members%ROWTYPE;
BEGIN
    IF p_gym_id IS NULL OR p_member_id IS NULL OR p_opt_in IS NULL THEN
        RAISE EXCEPTION 'Gym, member and consent choice are required.' USING ERRCODE = '22004';
    END IF;
    IF p_source IS NULL OR p_source NOT IN ('staff_form', 'csv_import', 'member_reply_stop', 'enquiry', 'member_desk') THEN
        RAISE EXCEPTION 'Unknown consent source.' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_member FROM public.members
    WHERE id = p_member_id AND gym_id = p_gym_id AND archived_at IS NULL
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Member not found.' USING ERRCODE = 'P0002';
    END IF;

    -- Repeating the current choice changes nothing and adds no history; a first stop is recorded.
    IF v_member.whatsapp_opt_in = p_opt_in AND (p_opt_in OR v_member.whatsapp_opt_out_at IS NOT NULL) THEN
        RETURN NEXT v_member;
        RETURN;
    END IF;

    IF p_opt_in AND EXISTS (
        SELECT 1 FROM public.member_consent_events e
        WHERE e.gym_id = p_gym_id AND e.member_id = p_member_id AND e.channel = 'whatsapp'
            AND e.action = 'withdrawn' AND e.source = 'member_reply_stop'
    ) THEN
        RAISE EXCEPTION 'This member replied STOP, so WhatsApp messages cannot be turned back on.' USING ERRCODE = '42501';
    END IF;

    PERFORM set_config('gympulse.consent_source', p_source, true);
    PERFORM set_config('gympulse.consent_recorded_by', coalesce(p_recorded_by::text, ''), true);
    UPDATE public.members
    SET whatsapp_opt_in = p_opt_in, updated_at = now()
    WHERE id = p_member_id AND gym_id = p_gym_id
    RETURNING * INTO v_member;
    -- Clear the markers so no later statement in this transaction can reuse them.
    PERFORM set_config('gympulse.consent_source', '', true);
    PERFORM set_config('gympulse.consent_recorded_by', '', true);

    RETURN NEXT v_member;
END;
$$;

REVOKE ALL ON FUNCTION public.gympulse_set_member_whatsapp_consent(uuid, uuid, boolean, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gympulse_set_member_whatsapp_consent(uuid, uuid, boolean, text, uuid) TO service_role;

-- 3. One-tap messages can be logged for any current member of the gym who has not stopped.
CREATE OR REPLACE FUNCTION public.gympulse_whatsapp_message_requires_consent()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM public.members
        WHERE id = NEW.member_id AND gym_id = NEW.gym_id AND archived_at IS NULL
            AND (whatsapp_opt_in OR whatsapp_opt_out_at IS NULL)
    ) THEN
        RAISE EXCEPTION 'This member has asked not to get WhatsApp messages.' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.gympulse_whatsapp_message_requires_consent() FROM PUBLIC, anon, authenticated;
