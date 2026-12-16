-- Run once in the deployed project's SQL editor after enabling pg_cron, pg_net
-- and Vault and adding the two named secrets. No token in scheduled SQL.
select cron.schedule(
 'halalscan-private-evidence-cleanup','*/10 * * * *',
 $job$
 select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name='halalscan_project_url') || '/functions/v1/community',
    headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||(select decrypted_secret from vault.decrypted_secrets where name='halalscan_cleanup_token')),
    body := '{}'::jsonb
 );
 $job$
);