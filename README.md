[![License: Apache-2.0](https://img.shields.io/badge/license-Apache_2.0-blue?style=for-the-badge)](LICENSE) [![Node.js](https://img.shields.io/badge/Node.js-v26-brightgreen?style=for-the-badge&logo=node.js&logoColor=white)](https://nodejs.org)

Web tool for inspecting and editing Cisco Unified Communications Manager (CUCM) **Busy Lamp Field (BLF)** button layouts across Cisco IP phones and Key Expansion Modules (KEM).

## Features

- **DN / EAN lookup** with predictive autocomplete (`/api/suggest`) and disambiguation when a pattern matches multiple partitions.
- **Live device status** (registration state, IP, owner, attached KEM models) and full physical button breakdown.
- **Inline BLF editor**: double-click a BLF cell to edit (`Enter` to confirm, `Escape` to revert), drag BLF rows to swap slots, and sort KEM modules alphabetically without touching base-phone buttons.
- **Excel round-trip**: export formatted `.xlsx` sheets (`Device`, `Button #`, `Number`, `Label`) and re-import them.
- **Mandatory review step**: both inline edits (`/preview-inline`) and `.xlsx` uploads (`/upload`) open a full preview with Cyrillic-to-ASCII `asciiLabel` transliteration before writing to CUCM (`/apply`).
- **Multi-cluster selector** driven by environment variables (`CUCM1`, `CUCM2`, ...).

## Screenshots
A maximum of five simple actions:
<img width="1705" height="260" alt="step1" src="https://github.com/user-attachments/assets/dd31dd83-fb76-4543-bc3f-d7a844de66a1" />
<img width="1693" height="883" alt="step2" src="https://github.com/user-attachments/assets/ff747da9-dec8-4a7f-911c-1e05c75eabf0" />
<img width="1699" height="861" alt="step3" src="https://github.com/user-attachments/assets/e837df29-2594-4c9a-a397-3f6c55079dd7" />
<img width="1691" height="911" alt="step4" src="https://github.com/user-attachments/assets/7928fef3-6f9b-47b7-8564-2a60fed5cd1f" />
<img width="1702" height="330" alt="step5" src="https://github.com/user-attachments/assets/c884d70f-71ae-458e-abe7-233a6c828d10" />

## Requirements

- Node.js 20.12+ (uses built-in `process.loadEnvFile()`)
- Network access from the app host to each CUCM Publisher on TCP `8443` (AXL and RisPort70)

## Create a CUCM Application User

Create a dedicated Application User in **Cisco Unified CM Administration** instead of reusing an admin account:

1. Open **User Management -> Application User** and click **Add New**.
2. Set **User ID** (for example, `blf_axl_user`) and a strong **Password**.
3. Leave **Controlled Devices** empty — AXL and RisPort access is granted via Access Control Groups, not device association.
4. Click **Save**.
5. Go to **User Management -> User Settings -> Access Control Group** and verify these built-in groups exist (or create a custom group with the roles below):
   - **Standard AXL API Access** — required for SOAP queries, button templates, `getPhone`, and `updatePhone`
   - **Standard RealtimeAndTraceCollection** — required for RisPort70 device registration status and IP lookup
6. Return to your Application User, click **Add to Access Control Group**, assign both groups, and click **Save**.

> Keep the account scoped to API access. Do not add `Standard CCM Super Users` unless your CUCM policy requires a custom role wrapper.

## Configuration

Copy `.env.example` to `.env` and fill in your clusters and credentials:

```env
# NODE_ENV=production

NODE_ENV=development

# HTTP server listening port
PORT=3006

# Secret key used to sign express-session cookies
SESSION_SECRET=change-me-to-a-strong-random-secret

AXL_LOGIN=cucm_axl_user
AXL_PASSWORD=cucm_axl_user_password

CUCM1=cucm_pb_ny.example.com:NY
CUCM2=cucm_pb_sj.example.com:SJ
```

- `CUCM<N>` uses `<fqdn>:<label>`.
- `SESSION_SECRET` is required when `NODE_ENV=production` (for example, `openssl rand -hex 32`).
- `certs/` is reserved for a local CA bundle when testing `NODE_ENV=production` with `CA_BUNDLE_PATH`; certificate and key files are ignored by Git.

## Sorting KEM BLF Buttons

When a device has BLF slots on Key Expansion Modules (`locationKind === 'kem'`), the editor toolbar shows two alphabetical sort buttons:

- **`A→Z Modules (Screen 1 → 2)`** — fills **all `Screen 1` BLF slots across all attached modules first** (`Module 1 Screen 1` -> `Module 2 Screen 1` -> ...), then **all `Screen 2` BLF slots** (`Module 1 Screen 2` -> `Module 2 Screen 2` -> ...). Within each screen group, slots are ordered by CUCM BLF `featureIndex`. This is screen-first grouping, not button #1 of every module followed by button #2.
- **`A→Z Modules (sequential)`** — fills KEM BLF slots top-to-bottom in physical table order (`Module 1 Screen 1` -> `Module 1 Screen 2` -> `Module 2 Screen 1` -> ...).

How both modes behave:

- Base-phone buttons (`locationKind === 'phone'`) are never touched.
- Empty KEM BLF slots are compacted to the end.
- Sorting updates the table in the browser only; click **`Review →`** (`/preview-inline`) and then **`Apply to CUCM`** (`/apply`) to write changes.

## Run Locally

```bash
npm install
node scripts/verifyProject.js

Copy your enterprise certificate chain to certs folder

NODE_ENV=development node server.js
```

Open `http://127.0.0.1:3006`. In `development`, `cookie.secure` is disabled so session state persists between preview and `/apply` over plain HTTP.

## Production Behind Nginx

Terminate TLS in Nginx and proxy to `http://127.0.0.1:3006`:

```nginx
server {
    listen 443 ssl;
    server_name https://blf.example.com;

    access_log /var/log/nginx/blf.example.com.access.log;
    error_log  /var/log/nginx/blf.example.com.error.log warn;

    client_max_body_size 5m;

    location / {
        proxy_pass http://127.0.0.1:3006;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }
}
```

Production notes:

- Set `NODE_ENV=production` and a strong `SESSION_SECRET`. `server.js` enables `trust proxy` and `cookie.secure` automatically.
- Trust the full CUCM certificate chain on the host — root CA, policy CA (if any), and intermediate CA (if any) `(cp root-ca.crt policy-ca.crt intermediate-ca.crt /usr/local/share/ca-certificates/ && update-ca-certificates)` so outbound TLS to :8443 passes verification.
- Do **not** run PM2 with `--watch`: writing daily logs in `logs/` restarts Node mid-request and clears in-memory sessions.

```bash
pm2 start /srv/express/cucm-blf-manager/server.js \
  --name cucm-blf-manager \
  --cwd /srv/express/cucm-blf-manager \
  --update-env
pm2 save
```

## Excel Format

Exported `.xlsx` files keep vertical `Device` / `Screen` layout markers and use `Button #`, `Number`, and `Label` headers. On upload, rows are matched sequentially to BLF and Speed Dial buttons; only BLF slots with a non-empty `Number` are written to CUCM.

- **Drag & drop onto the top search bar**: if the filename includes a `SEP...` device name (for example, `SEP001122334455-2026-12-20.xlsx`), the target device is detected automatically and the preview opens immediately; otherwise, an inline **Target device** input appears so you can enter the device name manually.

## License

Apache-2.0
