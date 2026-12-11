-- Cutover (ruling R3): the better-auth tables from before Clerk have no reader.
DROP TABLE IF EXISTS verification;
DROP TABLE IF EXISTS session;
DROP TABLE IF EXISTS account;
DROP TABLE IF EXISTS user;
