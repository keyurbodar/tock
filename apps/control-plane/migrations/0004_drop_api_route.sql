-- Gateway rollout (contract): every browser reaches its backend through app.kiko.works' gateway, so no route is stored.
ALTER TABLE user_backends DROP COLUMN api_route;
