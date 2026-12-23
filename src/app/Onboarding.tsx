import { useState } from 'react';
import { HardDriveDownload, Smartphone } from 'lucide-react';
import { useSettings } from '../stores/settings';
import { Button } from '../components/ui';
import { Logo } from '../components/Logo';

const STEPS = [
  { icon: <Logo className="h-24 w-24" />, title: 'Your music. Your world. Your wave.', text: 'WaveMuse is a private home for the music you own. No account, no streaming, no ads.' },
  { icon: <HardDriveDownload className="h-20 w-20 text-accent" />, title: 'Offline by design', text: 'Import from your device or Files app. Copies are stored in this browser and play without a connection. Keep your originals too.' },
  { icon: <Smartphone className="h-20 w-20 text-accent" />, title: 'Make it an app', text: 'On iPhone: open in Safari, tap Share, then Add to Home Screen. Install first, then import your music.' },
];

export function Onboarding() {
  const update = useSettings((s) => s.update);
  const [step, setStep] = useState(0);
  const s = STEPS[step]!;
  const last = step === STEPS.length - 1;
  return (
    <main className="onboarding">
      <div key={step} className="track-in flex flex-1 flex-col items-center justify-center text-center">
        {s.icon}
        <h1 className="mt-8 text-3xl font-bold tracking-tight">{s.title}</h1>
        <p className="mt-4 text-muted">{s.text}</p>
      </div>
      <div className="mb-5 flex justify-center gap-2" role="img" aria-label={`Step ${step + 1} of ${STEPS.length}`}>
        {STEPS.map((_, i) => <span key={i} className={`h-1.5 rounded-full transition-all ${i === step ? 'w-6 bg-[var(--accent)]' : 'w-1.5 bg-[var(--line)]'}`} />)}
      </div>
      <Button variant="primary" className="w-full" onClick={() => (last ? update({ onboarded: true }) : setStep(step + 1))}>
        {last ? 'Start listening' : 'Continue'}
      </Button>
      {!last && <button type="button" className="min-h-12 text-sm text-muted" onClick={() => update({ onboarded: true })}>Skip</button>}
    </main>
  );
}
