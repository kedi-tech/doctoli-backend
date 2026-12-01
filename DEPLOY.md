
## Deployment (server)

Every push to `main` copies this repo to the server and runs `deploy/server.sh` (Actions › Deploy).

- API: `http://SERVER_IP:3008` · docs: `http://SERVER_IP:3008/docs`.
- Later, `https://doctoli.kedi-tech.com`: point the reverse proxy at port 3008, set the organisation variable `API_URL`, set `TRUST_PROXY: "true"`, then redeploy every app.
- Demo mode: OTP code `000000`, no SMS. Demo accounts come from `prisma/seed.js`.
- Secrets are generated on the first deploy in `~/doctoli/secrets/backend.env` on the server, never in Git.
- Organisation secrets used: `SERVER_IP`, `SERVER_USER`, `SERVER_SSH_KEY`.
