-- 1. Create Tenant table
CREATE TABLE "Tenant" (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT,
    phone_number TEXT UNIQUE,
    associated_ip TEXT,
    ip_bound_at TIMESTAMP WITH TIME ZONE,
    otp_code TEXT,
    otp_expires_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- 2. Insert a default tenant for migration of existing data
INSERT INTO "Tenant" (id, name, phone_number) 
VALUES ('00000000-0000-0000-0000-000000000000', 'Default Tenant', 'default_system_number')
ON CONFLICT (id) DO NOTHING;

-- 3. Add tenant_id to Property
ALTER TABLE "Property" ADD COLUMN tenant_id UUID REFERENCES "Tenant"(id) ON DELETE CASCADE;
UPDATE "Property" SET tenant_id = '00000000-0000-0000-0000-000000000000' WHERE tenant_id IS NULL;
ALTER TABLE "Property" ALTER COLUMN tenant_id SET NOT NULL;

-- 4. Alter Message constraints
-- First drop constraint on Match referencing Message
ALTER TABLE "Match" DROP CONSTRAINT IF EXISTS "Match_messageId_fkey" CASCADE;

-- Now add tenant_id to Message
ALTER TABLE "Message" ADD COLUMN tenant_id UUID REFERENCES "Tenant"(id) ON DELETE CASCADE;
UPDATE "Message" SET tenant_id = '00000000-0000-0000-0000-000000000000' WHERE tenant_id IS NULL;
ALTER TABLE "Message" ALTER COLUMN tenant_id SET NOT NULL;

-- Drop old pkey and create composite pkey
ALTER TABLE "Message" DROP CONSTRAINT IF EXISTS "Message_pkey" CASCADE;
ALTER TABLE "Message" ADD PRIMARY KEY (id, tenant_id);

-- 5. Alter Match table
ALTER TABLE "Match" ADD COLUMN tenant_id UUID REFERENCES "Tenant"(id) ON DELETE CASCADE;
UPDATE "Match" SET tenant_id = '00000000-0000-0000-0000-000000000000' WHERE tenant_id IS NULL;
ALTER TABLE "Match" ALTER COLUMN tenant_id SET NOT NULL;

-- Re-add foreign key constraint with tenant_id composite
ALTER TABLE "Match" ADD CONSTRAINT "Match_messageId_tenantId_fkey" 
FOREIGN KEY ("messageId", tenant_id) REFERENCES "Message"(id, tenant_id) ON DELETE CASCADE;

-- 6. Add notification_status to Match
ALTER TABLE "Match" ADD COLUMN notification_status TEXT DEFAULT 'PENDING';
;
