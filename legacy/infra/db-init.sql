-- Executed once, by the official PostgreSQL container on an empty data volume.
\getenv app_password DILMS_PASSWORD
CREATE ROLE dilms LOGIN PASSWORD :'app_password' NOSUPERUSER NOCREATEDB NOCREATEROLE;
REVOKE ALL ON DATABASE dilms FROM PUBLIC;
GRANT CONNECT, CREATE, TEMPORARY ON DATABASE dilms TO dilms;
GRANT CREATE, USAGE ON SCHEMA public TO dilms;
