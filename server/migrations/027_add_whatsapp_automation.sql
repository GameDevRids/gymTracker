-- 027: automatic WhatsApp messages sent by the server through the Meta WhatsApp Cloud API, from one
-- shared Gymffeine number for every gym.
--
-- A new table, whatsapp_auto_messages, records each automatic send. (The existing whatsapp_messages
-- table is the log of the one-tap wa.me buttons and is left exactly as it is.) A row is written
-- BEFORE the message goes to Meta, and unique indexes make a second row for the same reminder or
-- payment impossible, so a retry, a second cron run or two overlapping runs can never send twice.
--
-- Per-gym switches go on gym_settings, all off by default: nothing is sent until an owner turns
-- automatic sending and a message kind on.
--
-- No existing rows are changed. RLS and gym isolation are as for every other table: owners can read
-- their own gym's rows; only the server (service_role) writes.

-- 1. A gym-scoped key on payments, so a message can point at a payment of the same gym only
--    (members and memberships already have one, from migration 007). id is the primary key, so
--    this always holds; it only adds an index.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payments_gym_id_id_key') THEN
        ALTER TABLE public.payments ADD CONSTRAINT payments_gym_id_id_key UNIQUE (gym_id, id);
    END IF;
END;
$$;

-- 2. The automatic message log.
CREATE TABLE IF NOT EXISTS public.whatsapp_auto_messages (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    gym_id uuid NOT NULL,
    member_id uuid NOT NULL,
    membership_id uuid,
    payment_id uuid,
    kind text NOT NULL,
    -- The India (Asia/Kolkata) date the message is for.
    send_date date NOT NULL,
    -- Meta's id for the message (wamid...), set once Meta accepts it; delivery updates match on it.
    wa_message_id text,
    status text NOT NULL DEFAULT 'queued',
    -- Meta's error code only: never the message, the phone number or Meta's error text.
    error_code text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    -- Cascades: deleting a gym (migration 017/024) or resetting the demo gym (018) removes these too.
    CONSTRAINT whatsapp_auto_messages_gym_fkey
        FOREIGN KEY (gym_id) REFERENCES public.gyms (id) ON DELETE CASCADE,
    CONSTRAINT whatsapp_auto_messages_gym_member_fkey
        FOREIGN KEY (gym_id, member_id) REFERENCES public.members (gym_id, id) ON DELETE CASCADE,
    CONSTRAINT whatsapp_auto_messages_gym_membership_fkey
        FOREIGN KEY (gym_id, membership_id) REFERENCES public.member_memberships (gym_id, id) ON DELETE CASCADE,
    CONSTRAINT whatsapp_auto_messages_gym_payment_fkey
        FOREIGN KEY (gym_id, payment_id) REFERENCES public.payments (gym_id, id) ON DELETE CASCADE,
    CONSTRAINT whatsapp_auto_messages_kind_valid
        CHECK (kind IN ('renewal_due', 'plan_ended', 'payment_received')),
    CONSTRAINT whatsapp_auto_messages_status_valid
        CHECK (status IN ('queued', 'sent', 'delivered', 'read', 'failed')),
    -- Reminders are about a membership; a payment message is about a payment.
    CONSTRAINT whatsapp_auto_messages_reminder_has_membership
        CHECK (kind = 'payment_received' OR membership_id IS NOT NULL),
    CONSTRAINT whatsapp_auto_messages_payment_has_payment
        CHECK (kind <> 'payment_received' OR payment_id IS NOT NULL),
    CONSTRAINT whatsapp_auto_messages_wa_id_length
        CHECK (wa_message_id IS NULL OR char_length(wa_message_id) <= 200),
    CONSTRAINT whatsapp_auto_messages_error_code_format
        CHECK (error_code IS NULL OR error_code ~ '^[A-Za-z0-9_.-]{1,40}$')
);

-- 3. Never twice. One reminder per member, kind, membership and India day...
CREATE UNIQUE INDEX IF NOT EXISTS whatsapp_auto_messages_one_reminder
    ON public.whatsapp_auto_messages (gym_id, member_id, kind, membership_id, send_date)
    WHERE kind IN ('renewal_due', 'plan_ended');
-- ...and one message per payment and kind.
CREATE UNIQUE INDEX IF NOT EXISTS whatsapp_auto_messages_one_per_payment
    ON public.whatsapp_auto_messages (payment_id, kind)
    WHERE payment_id IS NOT NULL;

-- Delivery updates from the webhook, the daily caps, and Settings' "last 7 days" counts.
CREATE UNIQUE INDEX IF NOT EXISTS whatsapp_auto_messages_wa_message_id
    ON public.whatsapp_auto_messages (wa_message_id)
    WHERE wa_message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS whatsapp_auto_messages_gym_created_idx
    ON public.whatsapp_auto_messages (gym_id, created_at DESC);
CREATE INDEX IF NOT EXISTS whatsapp_auto_messages_created_idx
    ON public.whatsapp_auto_messages (created_at DESC);

ALTER TABLE public.whatsapp_auto_messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.whatsapp_auto_messages FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.whatsapp_auto_messages TO authenticated;
GRANT ALL ON public.whatsapp_auto_messages TO service_role;

DROP POLICY IF EXISTS whatsapp_auto_messages_select_own_gym ON public.whatsapp_auto_messages;
CREATE POLICY whatsapp_auto_messages_select_own_gym ON public.whatsapp_auto_messages
    FOR SELECT TO authenticated USING (public.gympulse_user_has_gym(gym_id));

-- 4. Per-gym switches, all off by default (existing gyms get false; a gym with no gym_settings row
--    is treated as off by the server).
ALTER TABLE public.gym_settings
    ADD COLUMN IF NOT EXISTS whatsapp_auto_enabled boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS whatsapp_auto_renewal_due boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS whatsapp_auto_plan_ended boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS whatsapp_auto_payment_received boolean NOT NULL DEFAULT false;
