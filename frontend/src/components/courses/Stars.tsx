import { Star } from 'lucide-react';

/** 1 to 5 stars, shown, or chosen when onChange is given */
export function Stars({ value, onChange, size = 18 }: { value: number; onChange?: (v: number) => void; size?: number }) {
  return (
    <span className="inline-flex items-center gap-0.5" role={onChange ? 'radiogroup' : 'img'} aria-label={onChange ? 'Note' : `${value} sur 5`}>
      {[1, 2, 3, 4, 5].map((n) => {
        const icon = <Star style={{ width: size, height: size }} className={n <= value ? 'fill-black text-black' : 'text-[#bbb]'} strokeWidth={1.6} />;
        return onChange ? (
          <button key={n} type="button" role="radio" aria-checked={n === value} aria-label={`${n} étoile${n > 1 ? 's' : ''}`} onClick={() => onChange(n)} className="p-0.5">
            {icon}
          </button>
        ) : <span key={n}>{icon}</span>;
      })}
    </span>
  );
}
