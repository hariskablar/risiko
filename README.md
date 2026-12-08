# Strat

Strateška igra osvajanja teritorija za 2–6 igrača u pregledniku. Igra se uživo ili dopisno, a igrači ulaze preko linka, bez pravljenja naloga.

- **Vercel** služi aplikaciju (Next.js).
- **Supabase** čuva igru (Postgres), šalje promjene igračima odmah (Realtime) i prijavljuje igrače anonimno (Auth).
- Sva pravila su u bazi (`supabase/migrations/0001_strat.sql`): kockice baca server, a preglednik ne može upisati ništa mimo pravila.

## Postavljanje (sve u pregledniku, bez instalacije)

### 1. Supabase
1. Na [supabase.com](https://supabase.com) napravi novi projekat (besplatan plan je dovoljan). Lozinku baze sačuvaj, ali aplikaciji ne treba.
2. **SQL Editor → New query**: zalijepi cijeli sadržaj fajla [`supabase/setup.sql`](supabase/setup.sql) i klikni **Run**. Treba se pojaviti „Success. No rows returned“.
3. **Authentication → Sign In / Providers**: uključi **Allow anonymous sign-ins** i snimi.
4. **Project Settings → API** (ili dugme **Connect**): kopiraj **Project URL** i **anon / publishable** ključ. Tajni (service_role) ključ **ne** treba i ne stavlja se nigdje.

### 2. Vercel
1. Na [vercel.com](https://vercel.com) → **Add New… → Project** → importuj GitHub repozitorij `risiko`.
2. Prije klika na Deploy otvori **Environment Variables** i dodaj:
   - `NEXT_PUBLIC_SUPABASE_URL` = Project URL iz Supabase-a
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY` = anon/publishable ključ
3. **Deploy**. Ako si varijable dodao poslije prvog deploya: **Deployments → … → Redeploy**, jer se varijable ugrađuju pri buildu.

Gotovo: otvori adresu koju dodijeli Vercel, upiši ime, klikni **Napravi igru** i pošalji link prijateljima.

## Kako se igra
1. **Pojačanja**: na početku poteza dobiješ broj teritorija / 3 (najmanje 3), plus bonus za svaki cijeli kontinent (piše ispod mape). Klikni svoju teritoriju da postaviš armije (+1, +3, +5 ili sve).
2. **Napad**: klikni svoju teritoriju s najmanje 2 armije, pa susjednu protivničku. Napadač baca do 3 kocke, branilac do 2. Najveće kocke se porede po parovima, a kod izjednačenja pobjeđuje branilac. „Do kraja“ ponavlja napad dok ne osvojiš teritoriju ili ne ostaneš s jednom armijom. Poslije osvajanja biraš koliko armija prelazi.
3. **Premještanje**: jednom po potezu premjesti armije između povezanih vlastitih teritorija. Time se potez završava.
4. **Karte**: potez u kojem osvojiš bar jednu teritoriju donosi kartu. Tri ista znaka, tri različita ili bilo koja dva uz džokera mijenjaš za armije: 4, 6, 8, 10, 12, 15, pa svaki put 5 više. S 5 ili više karata zamjena je obavezna. Ko eliminiše igrača, uzima njegove karte.
5. **Vrijeme za potez** (bira se pri pravljenju igre): kad istekne, nepostavljene armije odu na nasumičnu teritoriju i potez prelazi na sljedećeg igrača.
6. **Predaja**: teritorije igrača koji se preda postaju neutralne (sive) i mogu se osvajati.
7. **Pobjeda**: ostani jedini igrač.

## Struktura
```
assets/world-map.svg            mapa svijeta (42 teritorije, 6 kontinenata), izvor oblika
src/lib/map.ts                  teritorije, kontinenti, bonusi, susjedstva i prolazi preko mora
src/lib/map-shapes.ts           oblici teritorija (generisano iz SVG-a)
src/lib/game.ts                 tipovi stanja, pozivi funkcija baze, tekstovi grešaka i dešavanja
src/lib/supabase.ts             klijent i anonimna prijava
src/components/Home.tsx         početna (nova igra, ulazak po kodu, moje igre, pravila)
src/components/GameScreen.tsx   ulazak u igru po linku, Realtime praćenje
src/components/Lobby.tsx        predvorje (igrači, boje, link, pokretanje)
src/components/Play.tsx         igra (faze, kocke, karte, igrači, dešavanja)
src/components/Board.tsx        SVG mapa (zumiranje, pomjeranje, tenkići)
src/components/Dice.tsx         animacija kocki na sredini ekrana
src/components/Mission.tsx      tajni zadatak (izvlačenje na početku, kartica s napretkom)
supabase/migrations/0001_strat.sql   tabele, RLS i sva pravila (funkcije game_*)
supabase/migrations/0002_map.sql     mapa (generisano)
supabase/migrations/0003_world_map.sql  prelazak postojeće baze na mapu svijeta (generisano)
supabase/migrations/0004_sync_map.sql   usklađivanje susjeda u bazi s mapom, bez brisanja igara (generisano)
supabase/migrations/0005_missions.sql   tajni zadaci (podjela na početku, provjera pobjede)
supabase/setup.sql                   0001 + 0002 + 0005 u jednom fajlu za SQL Editor
scripts/import-svg-map.ts       generiše src/lib/map-shapes.ts iz assets/world-map.svg
scripts/gen-map-sql.ts          generiše 0002, 0003, 0004 i setup.sql iz src/lib/map.ts
scripts/test-db.mjs             test baze: botovi odigraju cijele partije na PGlite-u
```

## Razvoj (za računar na kojem se smiju instalirati paketi)
```
npm install
cp .env.example .env.local      # upiši URL i ključ
npm run dev                     # http://localhost:3000
npm run typecheck
npm run test:db                 # pravila igre na Postgresu u memoriji (PGlite), bez Supabase-a
npm run map:import              # poslije izmjene assets/world-map.svg: obnovi src/lib/map-shapes.ts
npm run gen:sql                 # poslije izmjene mape: obnovi 0002, 0003, 0004 i setup.sql
```
Izmjena pravila na već postavljenoj bazi: napiši novu migraciju (`0006_….sql`) i pokreni je u SQL Editoru. `setup.sql` je samo za praznu bazu.

**Prelazak na mapu svijeta:** ako je baza postavljena prije ove mape, u SQL Editoru pokreni [`supabase/migrations/0003_world_map.sql`](supabase/migrations/0003_world_map.sql). Ona briše sve postojeće igre (bile su na staroj mapi) i upisuje novu mapu.

**Server javlja „Teritorije nisu susjedne.” za susjedne teritorije:** susjedi u bazi nisu isti kao u `src/lib/map.ts`. U SQL Editoru pokreni [`supabase/migrations/0004_sync_map.sql`](supabase/migrations/0004_sync_map.sql) — ne briše igre.

**Tajni zadaci:** na bazi postavljenoj prije zadataka u SQL Editoru pokreni [`supabase/migrations/0005_missions.sql`](supabase/migrations/0005_missions.sql). Ne briše igre; igre u toku odmah dobiju zadatke. Svaki igrač na početku izvuče zadatak (kontinenti, 24 teritorije, 18 teritorija s 2 armije ili uništenje druge boje) i pobjeđuje čim ga ispuni na svom potezu; i dalje pobjeđuje i onaj ko ostane jedini u igri.
