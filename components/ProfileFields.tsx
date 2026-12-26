'use client';
import { CITIES } from '@/lib/geo';

export interface Profile { name: string; city: string; locality: string; address_line: string; diet: string; allergens: string[]; budget: string }
export const DIET_LABELS: Record<string, string> = { veg: 'Vegetarian', jain: 'Jain', eggetarian: 'Eggetarian', nonveg: 'Non-vegetarian' };
export const ALLERGEN_LABELS: Record<string, string> = { peanut: 'Peanut', tree_nut: 'Tree nuts', dairy: 'Dairy', gluten: 'Gluten', soy: 'Soy', egg: 'Egg', shellfish: 'Shellfish', fish: 'Fish' };

export const toPayload = (p: Profile) => ({ ...p, budget: p.budget ? Number(p.budget) : null });

export function ProfileFields({ value, onChange, full }: { value: Profile; onChange: (p: Profile) => void; full?: boolean }) {
  const set = (patch: Partial<Profile>) => onChange({ ...value, ...patch });
  const custom = value.allergens.filter((a) => !ALLERGEN_LABELS[a]);
  return (
    <>
      {full && <label className="field"><span>Name</span><input value={value.name} onChange={(e) => set({ name: e.target.value })} autoComplete="name" maxLength={60} /></label>}
      <fieldset className="field">
        <legend>I eat</legend>
        <div className="choices">
          {Object.entries(DIET_LABELS).map(([key, label]) => (
            <label key={key} className="choice"><input type="radio" name="diet" checked={value.diet === key} onChange={() => set({ diet: key })} /><span>{label}</span></label>
          ))}
        </div>
      </fieldset>
      <fieldset className="field">
        <legend>Never give me</legend>
        <div className="choices">
          {Object.entries(ALLERGEN_LABELS).map(([key, label]) => (
            <label key={key} className="choice avoid">
              <input type="checkbox" checked={value.allergens.includes(key)} onChange={(e) => set({ allergens: e.target.checked ? [...value.allergens, key] : value.allergens.filter((a) => a !== key) })} />
              <span>{label}</span>
            </label>
          ))}
          {custom.map((a) => <label key={a} className="choice avoid"><input type="checkbox" checked onChange={() => set({ allergens: value.allergens.filter((x) => x !== a) })} /><span>{a}</span></label>)}
        </div>
      </fieldset>
      <div className="row">
        <label className="field"><span>City</span>
          <select value={value.city} onChange={(e) => set({ city: e.target.value, locality: Object.keys(CITIES[e.target.value])[0] })}>{Object.keys(CITIES).map((c) => <option key={c}>{c}</option>)}</select>
        </label>
        <label className="field"><span>Area</span>
          <select value={value.locality} onChange={(e) => set({ locality: e.target.value })}>{Object.keys(CITIES[value.city]).map((c) => <option key={c}>{c}</option>)}</select>
        </label>
      </div>
      {full && (
        <div className="row">
          <label className="field"><span>Flat and street</span><input value={value.address_line} onChange={(e) => set({ address_line: e.target.value })} autoComplete="street-address" maxLength={160} /></label>
          <label className="field"><span>Usual budget in ₹ (optional)</span><input inputMode="numeric" value={value.budget} onChange={(e) => set({ budget: e.target.value.replace(/\D/g, '').slice(0, 6) })} /></label>
        </div>
      )}
    </>
  );
}
