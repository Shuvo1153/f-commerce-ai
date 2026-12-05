# Production deployment

The public architecture is a NestJS API on Render, a Next.js storefront on
Vercel, and PostgreSQL plus image storage on Supabase. The root `render.yaml`
deploys the API only; Vercel deploys the `frontend` directory.

The configured Render API is currently
`https://f-commerce-api-w6no.onrender.com`. Use the URL shown in the Render
dashboard if the service URL changes.

## 1. Configure the Render API

In Render, open the existing `f-commerce-api` Blueprint service, connect it to
`Shuvo1153/f-commerce-ai`, and deploy from `main`. The Blueprint uses the
backend Dockerfile and checks `/api/v1/health`. Keep auto-deploy enabled if
pushes to `main` should deploy automatically.

Set these variables in the Render service's **Environment** settings:

| Variable | Value |
| --- | --- |
| `DATABASE_URL` | Supabase PostgreSQL session-pooler connection URL |
| `DIRECT_URL` | Supabase direct connection URL for Prisma migrations |
| `JWT_SECRET` | A long, randomly generated secret; keep it private |
| `SUPABASE_URL` | Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase service-role key; never put this in the frontend |
| `FRONTEND_URL` | The Vercel production origin, for example `https://your-store.vercel.app` |
| `PUBLIC_BACKEND_URL` | The Render API origin; the Blueprint currently sets this to the URL above |

`SUPABASE_STORAGE_BUCKET` is set to `product-images` in the Blueprint. The
bucket must exist in Supabase and be public for product/profile images.

For Vercel preview deployments, optionally add `CORS_ORIGINS` as a
comma-separated list of exact HTTPS origins. Do not use wildcard origins.
`GROQ_API_KEY` is optional and enables the AI assistant. SSLCommerz variables
are optional; keep `SSLCOMMERZ_IS_LIVE=false` while using sandbox credentials.

Before deploying the updated API code, ensure `FRONTEND_URL` is set to the
HTTPS production Vercel origin. The updated API validates production CORS
origins at startup and will not start with an invalid or non-HTTPS origin. If
the Vercel project does not exist yet, create it first using the steps below,
set its `BACKEND_URL`, deploy it, then return to Render to set `FRONTEND_URL`.

The backend Dockerfile runs `prisma migrate deploy` when the service starts.
No new migration is included in this project change. Review Render logs after a
deployment and do not add or run schema migrations without reviewing them.

## 2. Deploy the storefront to Vercel

1. In Vercel, choose **Add New → Project** and import
   `https://github.com/Shuvo1153/f-commerce-ai`.
2. Set **Root Directory** to `frontend`. Keep the **Next.js** framework preset,
   default build command (`npm run build`), and default output settings.
3. If Vercel offers **Include source files outside the Root Directory**, enable
   it so the project can use the repository-level npm workspace lockfile.
4. Add `BACKEND_URL` with the Render API origin, for example
   `https://f-commerce-api-w6no.onrender.com`. Set it for **Production** and
   **Preview** deployments. Do not add database, JWT, or Supabase secrets to
   Vercel.
5. In **Settings → Git**, use `main` as the Production Branch and leave
   automatic production deployments enabled.
6. Deploy. Copy the resulting production domain, then set Render's
   `FRONTEND_URL` to that exact origin and redeploy the API if needed.
7. If the Render API service has a different URL, update both `BACKEND_URL` in
   Vercel and `PUBLIC_BACKEND_URL` in Render to match it.

No `vercel.json` is required: Vercel's Next.js preset uses the app's
`frontend/next.config.js`. Production builds require `BACKEND_URL` and reject
localhost or non-HTTPS API origins. Local development defaults to
`http://localhost:3001`.

## 3. Automatic deployments

The Render Blueprint sets `autoDeployTrigger: commit` for `main`. Vercel should
use its Git integration with `main` as the Production Branch and automatic
production deployments enabled. The repository currently has no GitHub Actions
deployment workflow; do not add deploy-hook secrets unless a workflow is added.

## 4. Verify the deployment

After both services deploy:

1. Open `https://<render-api-domain>/api/v1/health`; expect HTTP 200 and
   `{"status":"ok","service":"F-Commerce API"}`.
2. Open `https://<render-api-domain>/api/v1/products`; expect a JSON product
   list. This also verifies the API can query its database.
3. Open the Vercel production URL, then visit `/login` and `/signup`.
4. Create a test account, sign in, open a product, add it to the cart, and
   check `/profile`. Use a test account rather than sharing a real password.
5. Check browser developer tools and Render logs if a request fails. Verify
   profile/product images load; image uploads require the Supabase bucket and
   service-role variables to be configured.
6. Test the AI assistant only if `GROQ_API_KEY` is set. Test online payments
   only with SSLCommerz sandbox credentials before enabling live mode.

The API health and product endpoints have been checked from this workspace and
returned HTTP 200. The Vercel dashboard deployment and its environment settings
still need to be completed and verified by a project administrator.

Render's free service may sleep while idle, and Supabase's free project may
pause after inactivity. The first request afterward can take longer while they
wake up.
