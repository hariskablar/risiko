import GameScreen from '@/components/GameScreen';

export default async function Page({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return <GameScreen code={decodeURIComponent(code).toUpperCase()} />;
}
