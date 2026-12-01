
## Deployment (server)

Every push to `main` copies this repo to the server and runs `deploy/server.sh` (Actions › Deploy).

- API: `https://doctoli.kedi-tech.com` · docs: `https://doctoli.kedi-tech.com/docs`. The server's reverse proxy forwards that domain to port 3000.
- Demo mode: OTP code `000000`, no SMS. Demo accounts come from `prisma/seed.js`.
- Secrets are generated on the first deploy in `~/doctoli/secrets/backend.env` on the server, never in Git.
- Organisation secrets used: `SERVER_IP`, `SERVER_USER`, `SERVER_SSH_KEY`.
