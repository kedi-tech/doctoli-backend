# DÔCTÔLI — Backend

API des sept applications DÔCTÔLI : patient, pharmacie, coursier, clinique, exploitation, gouvernance et assureur.
Stack : Fastify 5, Prisma 6 (MySQL), JWT, Zod, JavaScript (ESM).

## Démarrage rapide

```bash
cp .env.example .env      # renseignez DATABASE_URL et générez les secrets (voir docs/BACKEND.md §2)
npm install
npm run db:migrate        # crée les tables
npm run db:seed           # données de démonstration
npm run dev               # http://localhost:3000   ·   Swagger : http://localhost:3000/docs
```

Connexion de démonstration : `POST /v1/auth/otp/request { "phone": "620000001", "app": "patient" }`, puis `POST /v1/auth/otp/verify` avec le code `000000`.

## Documentation

| Document | Pour qui |
|---|---|
| [docs/FRONTEND-API.md](docs/FRONTEND-API.md) | Équipes frontend : conventions, authentification, correspondance contrat → endpoints, parcours |
| [docs/BACKEND.md](docs/BACKEND.md) | Équipe backend et exploitation : architecture, sécurité, configuration, données, mise en production |
| [docs/ACTIONS.md](docs/ACTIONS.md) | Journal de réalisation et décisions |
| [docs/openapi.json](docs/openapi.json) | Contrat OpenAPI 3 (aussi servi sur `/docs/json`) |
| [collection/doctoli.postman_collection.json](collection/doctoli.postman_collection.json) | Collection Postman (importable dans Bruno et Insomnia) |

## Scripts

`dev` · `start` · `check` (syntaxe) · `test` (domaine) · `test:e2e` (parcours, base seedée) · `db:migrate` · `db:deploy` · `db:seed` · `db:reset` · `openapi` · `collection:postman`
