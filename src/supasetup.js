// One-click Supabase setup for a new user. Runs in the PC app only.
// The person gives a Supabase access token (made on their own account). It is used for this run and never saved.

export const SETUP_SQL = `create table if not exists trades (id text primary key, data jsonb not null, updated_at timestamptz default now());
create table if not exists deleted_items (id text primary key, deleted_at timestamptz default now());
create table if not exists journal_settings (id text primary key, data jsonb not null, updated_at timestamptz default now());
alter table trades add column if not exists synced_at timestamptz not null default now();
alter table deleted_items add column if not exists synced_at timestamptz not null default now();
alter table journal_settings add column if not exists synced_at timestamptz not null default now();
create or replace function trades_guard() returns trigger language plpgsql as $$ begin if new.id = '__settings__' then return null; end if; if new.data ? 'data' then new.data := new.data - 'data'; end if; new.synced_at := clock_timestamp(); return new; end $$;
create or replace function touch_synced_at() returns trigger language plpgsql as $$ begin new.synced_at := clock_timestamp(); return new; end $$;
drop trigger if exists trades_guard_trg on trades;
create trigger trades_guard_trg before insert or update on trades for each row execute function trades_guard();
drop trigger if exists deleted_items_touch on deleted_items;
create trigger deleted_items_touch before insert or update on deleted_items for each row execute function touch_synced_at();
drop trigger if exists journal_settings_touch on journal_settings;
create trigger journal_settings_touch before insert or update on journal_settings for each row execute function touch_synced_at();
create index if not exists trades_synced_at_idx on trades (synced_at);
alter table trades enable row level security;
alter table deleted_items enable row level security;
alter table journal_settings enable row level security;
drop policy if exists "me trades" on trades;
create policy "me trades" on trades for all to authenticated using (true) with check (true);
drop policy if exists "me deleted" on deleted_items;
create policy "me deleted" on deleted_items for all to authenticated using (true) with check (true);
drop policy if exists "me settings" on journal_settings;
create policy "me settings" on journal_settings for all to authenticated using (true) with check (true);
insert into storage.buckets (id, name, public) values ('screenshots', 'screenshots', false) on conflict (id) do nothing;
drop policy if exists "me screenshots" on storage.objects;
create policy "me screenshots" on storage.objects for all to authenticated using (bucket_id = 'screenshots') with check (bucket_id = 'screenshots');`;

const STEPS = [
  "Checking your Supabase account",
  "Creating your private project (this takes 1 to 3 minutes)",
  "Setting up the tables",
  "Getting your keys",
  "Creating your login",
  "Locking the project so nobody else can sign up",
];

export const STEP_NAMES = STEPS;

function randomPass(n = 28) {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const a = new Uint32Array(n); globalThis.crypto.getRandomValues(a);
  return Array.from(a, x => chars[x % chars.length]).join("");
}

const wait = ms => new Promise(r => setTimeout(r, ms));

// mgmt(method, path, body) -> { status, json }  (talks to api.supabase.com with the token)
// state: { ref } lets a retry continue with the same project instead of making a second one.
export async function runSetup({ mgmt, email, password, state = {}, onStep = () => {}, fetchFn = fetch, projectUrl = ref => `https://${ref}.supabase.co`, sleep = wait, region = "americas" }) {
  const must = async (label, p) => {
    const r = await p;
    if (r.status >= 200 && r.status < 300) return r.json;
    const m = (r.json && (r.json.message || r.json.error || r.json.msg)) || "";
    const err = new Error(`${label} failed (${r.status})${m ? ": " + (typeof m === "string" ? m : JSON.stringify(m)) : ""}`);
    err.status = r.status; throw err;
  };

  onStep(0);
  if (!state.ref) {
    const orgs = await must("Reading your Supabase account", mgmt("GET", "/v1/organizations"));
    if (!Array.isArray(orgs) || !orgs.length) throw new Error("No Supabase organization was found on this account. Open supabase.com, make sure you can see the dashboard, and try again.");
    onStep(1);
    let proj;
    try {
      proj = await must("Creating the project", mgmt("POST", "/v1/projects", { name: "Trading Journal", organization_slug: orgs[0].slug, db_pass: randomPass(), region_selection: { type: "smartGroup", code: region } }));
    } catch (e) {
      if (e.status === 402 || /limit|quota|maximum/i.test(e.message)) e.message += " Free Supabase accounts can have 2 active projects. Pause or delete one in the Supabase dashboard, then try again.";
      throw e;
    }
    state.ref = proj.ref || proj.id;
  } else onStep(1);
  const ref = state.ref, url = projectUrl(ref);

  // wait for the project to come up
  let ok = false;
  for (let i = 0; i < 60; i++) {
    const r = await mgmt("GET", `/v1/projects/${ref}`);
    if (r.status === 200 && r.json && r.json.status === "ACTIVE_HEALTHY") { ok = true; break; }
    if (r.status === 200 && r.json && /INIT_FAILED|REMOVED/.test(r.json.status || "")) throw new Error("Supabase could not start the project (" + r.json.status + "). Delete it in the dashboard and try again.");
    await sleep(5000);
  }
  if (!ok) throw new Error("The project is taking longer than expected to start. Wait a few minutes, then press the button again. It will continue with the same project.");

  onStep(2);
  let lastErr;
  for (let i = 0; i < 6; i++) {
    const r = await mgmt("POST", `/v1/projects/${ref}/database/query`, { query: SETUP_SQL });
    if (r.status >= 200 && r.status < 300) { lastErr = null; break; }
    const m = JSON.stringify(r.json || "");
    if (/already exists/i.test(m)) { lastErr = null; break; } // a retry after a partial run
    lastErr = new Error(`Setting up the tables failed (${r.status}) ${m.slice(0, 200)}`);
    await sleep(5000);
  }
  if (lastErr) throw lastErr;

  onStep(3);
  const keys = await must("Reading the project keys", mgmt("GET", `/v1/projects/${ref}/api-keys?reveal=true`));
  let key = (keys.find(k => k.type === "publishable") || {}).api_key;
  if (!key) {
    try { await mgmt("POST", `/v1/projects/${ref}/api-keys`, { type: "publishable", name: "default" }); } catch {}
    const k2 = await must("Reading the project keys", mgmt("GET", `/v1/projects/${ref}/api-keys?reveal=true`));
    key = (k2.find(k => k.type === "publishable") || k2.find(k => k.name === "anon") || k2.find(k => k.type === "legacy" && /anon/i.test(k.name || "")) || {}).api_key;
  }
  if (!key) throw new Error("Could not find a public key on the new project.");

  onStep(4);
  await must("Turning on instant sign-up for your login", mgmt("PATCH", `/v1/projects/${ref}/config/auth`, { mailer_autoconfirm: true, external_email_enabled: true, disable_signup: false }));
  let made = false, le;
  for (let i = 0; i < 12 && !made; i++) {
    let res, j = {};
    try {
      res = await fetchFn(`${url}/auth/v1/signup`, { method: "POST", headers: { "Content-Type": "application/json", apikey: key }, body: JSON.stringify({ email, password }) });
      j = await res.json().catch(() => ({}));
    } catch (e) { le = e; await sleep(5000); continue; } // the new address may not be reachable yet
    if (res.ok || /already registered|already been registered/i.test(JSON.stringify(j))) { made = true; break; }
    le = new Error(j.msg || j.error_description || j.message || `Creating your login failed (${res.status})`);
    if (![404, 429].includes(res.status) && res.status < 500) throw le;
    await sleep(5000);
  }
  if (!made) throw le || new Error("Creating your login failed.");

  onStep(5);
  await must("Locking sign-ups", mgmt("PATCH", `/v1/projects/${ref}/config/auth`, { disable_signup: true }));
  return { url, anon: key, ref };
}
