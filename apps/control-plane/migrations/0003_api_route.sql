-- Gateway rollout (expand): which route each user's browser takes to their backend. Every existing user stays direct;
-- the operator flips users to 'gateway' one at a time. Contract drops the column once everyone is on the gateway.
ALTER TABLE user_backends ADD COLUMN api_route TEXT NOT NULL DEFAULT 'direct' CHECK (api_route IN ('direct', 'gateway'));
