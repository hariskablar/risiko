// Prikazuje se kad aplikacija nema Supabase varijable (npr. prvi deploy na Vercel).
export default function Setup() {
  return (
    <main className="home">
      <div className="card setup">
        <h1>Strat još nije povezan s bazom</h1>
        <p>U Vercel projektu dodaj varijable okruženja (Settings → Environment Variables), pa ponovo pokreni deploy:</p>
        <pre>
          NEXT_PUBLIC_SUPABASE_URL{'\n'}NEXT_PUBLIC_SUPABASE_ANON_KEY
        </pre>
        <p className="muted">Uputstvo korak po korak je u README.md u repozitoriju.</p>
      </div>
    </main>
  );
}
