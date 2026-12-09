# F-Commerce Marketplace

E-commerce marketplace based on the supplied technical architecture.

## Services

- `frontend`: Next.js customer storefront
- `backend`: NestJS REST API and Prisma database layer
- Groq: product discovery assistant (requires an API key)
- PostgreSQL: marketplace source of truth

## Quick start

1. Copy `.env.example` to `.env`.
2. Set `GROQ_API_KEY` in `.env` to enable the shopping assistant. The store works without it.
   Image-based product search uses `GROQ_VISION_MODEL` (default `qwen/qwen3.8-27b`), which must be available to your Groq API key.
3. Start PostgreSQL:
   ```bash
   docker compose up -d postgres
   ```
4. Install JavaScript dependencies:
   ```bash
   npm.cmd install
   ```
5. Configure the database:
   ```bash
   npm.cmd run db:migrate
   npm.cmd run db:seed
   ```
6. Start the applications:
   ```bash
   npm.cmd run dev
   ```

Run `npm.cmd run dev` from the project root or the `frontend` folder to start both the frontend and backend together. The storefront waits for the backend health check before starting and runs at `http://localhost:3000`.
Run this command only once at a time. If port 3000 is already in use, stop the other dev session before starting another; multiple Next.js dev servers share the same build-output directory.

The shopping assistant accepts JPG, PNG, and WebP product photos up to 5 MB. It analyzes the photo with the configured Groq vision model, searches active in-stock products, and visually compares the closest catalog images before recommending them. Uploaded photos are sent to Groq for analysis and are not saved as store products or uploaded to image storage.

## Homepage featured products

Open `/admin/login` to sign in as an administrator, then use `/admin` to manage homepage slider sections and create additional admin accounts. Only existing admins can create additional accounts. Create as many sections as needed, select active products that have stock, and reorder sections and products without changing code. Each featured product rotates through its uploaded images every three seconds; sellers can upload up to eight images per product from the business dashboard.

## Birthday special discount

New customer registration requires a date of birth. Existing customers can save it once from `/profile`; only an administrator can correct it afterward. The default 10% birthday discount is applied server-side to active products at their current selling prices, including sale prices, and excludes delivery. It is valid on the birthday only, once per customer per birthday year; Feb 29 birthdays are observed on Feb 28 in non-leap years. Admins can enable or disable the offer, change the percentage and minimum subtotal, view upcoming birthdays and redemption history, and correct customer dates from `/admin`.

The backend uses `BIRTHDAY_TIME_ZONE` for birthday and future-date checks (default `Asia/Dhaka` in `.env.example`). Set it to the store’s IANA timezone if the server operates in another timezone. Apply the new database migration with `npm.cmd run db:migrate` for local development or `npm.cmd run db:deploy` for deployment.

## Product review and New Arrivals

Seller-submitted products start in **Pending review** and stay hidden from customers until an admin approves them from `/admin`. Rejected listings remain hidden and can be reviewed again by an admin. Sellers can manage stock and images while a product is pending, but cannot publish or hide a listing before approval. Existing active and inactive listings are preserved as approved by the database migration.

The homepage New Arrivals carousel loads the 12 newest approved, active, in-stock products that have uploaded images. It advances every three seconds, loops continuously, supports arrows, pagination, and touch swipes, and refreshes its data every 15 seconds and when the page regains focus.

For the first administrator, set a private `ADMIN_BOOTSTRAP_KEY` in the root `.env` and restart the backend. Generate a strong key with:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

Open `/admin/setup`, enter that key, and create the owner account with a password of at least 12 characters. First-admin setup is disabled as soon as an admin exists; remove `ADMIN_BOOTSTRAP_KEY` from `.env` after setup. Keep the key private and never commit `.env`.

Alternatively, an existing user can be granted the `ADMIN` role directly in PostgreSQL (replace the email):

```sql
INSERT INTO "UserRole" ("id", "userId", "role")
SELECT gen_random_uuid()::text, "id", 'ADMIN'
FROM "User"
WHERE "email" = 'owner@example.com'
ON CONFLICT ("userId", "role") DO NOTHING;
```

Use the database command above only to provision the first admin. Keep admin access limited to trusted accounts; admin APIs verify roles from the database, not client-provided data. Admin account creation requires a password of at least 12 characters.

## Product inventory

Sellers enter a product's available quantity when publishing it and can view and update the exact quantity from the business dashboard. Customers only see whether a product is in stock or out of stock; exact quantities are not included in public product responses. Products with zero stock remain visible but cannot be added to the cart or ordered. Stock is reserved atomically when an order is placed to prevent overselling, and is returned if an online payment fails or is cancelled.

For products in Men's Collection and Women's Collection, sellers choose one sizing system per listing: letter sizes (S, M, L, XL, XXL) or numeric sizes (36, 38, 40, 42, 44). They select the sizes they sell and enter each size's stock separately; the dashboard keeps the product's total stock equal to the sum of those sizes. Sellers can add sizes to existing listings and update each size's quantity. Customers can choose only an in-stock size on the product page; the selected size is saved with the order, and its stock is reserved and restored with the product inventory.

The inventory migration carries over the sum of existing variant quantities. Products without variant quantities start at zero, so sellers should verify and enter their actual stock in the dashboard after migrating.

## Shared cloud database (Supabase)

The backend uses PostgreSQL, so every group member can share the same records by pointing their backend at the same Supabase project:

1. Create a Supabase project and a **public** Storage bucket named `product-images`.
2. In the project’s database settings, use the **session-pooler** connection string (port `5432`) for `DATABASE_URL` and the direct connection string for `DIRECT_URL`, which Prisma uses for migrations. The direct connection may require IPv6; if unavailable, use Supabase's session pooler for `DIRECT_URL` as well. Avoid the transaction pooler for Prisma migrations.
3. Set `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in `.env` using the project URL and server-side secret key. Keep the key private on the backend; never put it in frontend code or commit `.env`.
4. Set the same `JWT_SECRET` on every backend instance, then apply the schema:
   ```powershell
   npm.cmd run db:deploy
   ```
5. To preserve records from the current local PostgreSQL database, first make sure the Supabase database is empty and the migration above has succeeded. In Ubuntu/WSL, export and import the table data (this preserves user and product IDs; do not run the seed command first):
   ```bash
   read -rsp "Supabase direct connection URL: " DIRECT_URL; echo
   sudo -u postgres pg_dump --data-only --no-owner --no-acl \
     --exclude-table=public._prisma_migrations --dbname=fcommerce \
     > /tmp/fcommerce-data.sql
   psql "$DIRECT_URL" --set=ON_ERROR_STOP=on --file=/tmp/fcommerce-data.sql
   ```
   Keep the dump until you have checked the cloud data. It contains account data, so protect it and remove it when no longer needed.
6. Back in the project folder, run `npm.cmd run storage:migrate` to copy existing local product images into the Supabase bucket and update their database URLs.

Each member must configure their backend `.env` with the same `DATABASE_URL` and `JWT_SECRET`. Every backend that accepts product image uploads also needs `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`, kept private on the server. For Docker Compose, also set `COMPOSE_DATABASE_URL` to the cloud database URL. New user accounts, products, orders, and other database records will then be shared. Product images uploaded while Supabase Storage is configured will also be shared.

## Online payments (bKash and Nagad)

Checkout supports cash on delivery and SSLCommerz hosted online payments. Customers who select online payment are redirected to SSLCommerz, where available methods (including bKash or Nagad, subject to the merchant account’s enabled channels) can be selected. The backend verifies successful transactions with SSLCommerz before marking an order paid.

1. Create an SSLCommerz sandbox account and add its `SSLCOMMERZ_STORE_ID` and `SSLCOMMERZ_STORE_PASSWORD` to the backend `.env`.
2. Keep `SSLCOMMERZ_IS_LIVE=false` while testing. Change it to `true` only after replacing the sandbox credentials with production credentials.
3. Set `PUBLIC_BACKEND_URL` and `FRONTEND_URL` to the externally reachable HTTPS URLs of the backend and storefront for hosted checkout. The localhost values in `.env.example` are for local configuration only; SSLCommerz must be able to reach the backend callback and IPN URLs.
4. Configure the SSLCommerz IPN URL in the merchant panel as `{PUBLIC_BACKEND_URL}/api/v1/payments/sslcommerz/ipn`.

Online payments are limited to ৳10–৳500,000 per order, following the SSLCommerz API limits. Keep all gateway credentials on the backend and never commit `.env`.

## Presentation link

Install Cloudflare Tunnel once:

```powershell
winget install --id Cloudflare.cloudflared --exact
```

Stop any running development command, then run this from the `frontend` folder:

```powershell
npm.cmd run present
```

The terminal prints a temporary public `https://…trycloudflare.com` link. Share it while the command remains running; press `Ctrl+C` to close it. The link is public, so use demo data and stop the tunnel after your presentation.

## Public website and group deployment

The Render Blueprint deploys the NestJS API only. Deploy the Next.js storefront
from `frontend` on Vercel and configure its `BACKEND_URL` to the Render API
origin. See [DEPLOYMENT.md](./DEPLOYMENT.md) for dashboard setup, environment
variables, and production checks.

Add groupmates as GitHub collaborators under **Settings → Collaborators**, or
have them contribute with pull requests. Only merged changes reach the shared
website. Everyone using the deployed app writes to the same Supabase database;
images are shared when Supabase Storage is configured.

