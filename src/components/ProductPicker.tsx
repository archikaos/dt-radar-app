import { useId, useState } from 'react';
import { matchesSearch } from '../lib/filters.ts';
import type { IndexProduct } from '../lib/types.ts';

export interface PickedProduct { id: string; relevance: 'primary' | 'mentioned' }

export interface ProductPickerProps {
  products: IndexProduct[];
  value: PickedProduct[];
  onChange(next: PickedProduct[]): void;
  label?: string;
  /** False hides the relevance choice, for lists where every product counts the same. */
  relevance?: boolean;
}

/** Multi-select of products with a relevance per product. */
export function ProductPicker({ products, value, onChange, label = 'Products', relevance = true }: ProductPickerProps) {
  const id = useId();
  const [query, setQuery] = useState('');
  const chosen = new Set(value.map(v => v.id));
  const matches = query.trim() === ''
    ? []
    : products.filter(p => !chosen.has(p.id) && matchesSearch(p, query)).sort((a, b) => a.name.localeCompare(b.name)).slice(0, 8);
  const nameOf = (productId: string) => products.find(p => p.id === productId)?.name ?? productId;

  const add = (productId: string) => {
    onChange([...value, { id: productId, relevance: value.some(v => v.relevance === 'primary') ? 'mentioned' : 'primary' }]);
    setQuery('');
  };

  return (
    <div className="field picker">
      <label htmlFor={id}>{label}</label>
      {value.length > 0 && (
        <ul className="picked">
          {value.map(item => (
            <li key={item.id}>
              <span className="picked-name">{nameOf(item.id)}</span>
              {relevance && (
                <select aria-label={`Relevance of ${nameOf(item.id)}`} value={item.relevance}
                  onChange={e => onChange(value.map(v => (v.id === item.id ? { ...v, relevance: e.target.value as PickedProduct['relevance'] } : v)))}>
                  <option value="primary">Primary</option>
                  <option value="mentioned">Mentioned</option>
                </select>
              )}
              <button type="button" className="button small" aria-label={`Remove ${nameOf(item.id)}`} onClick={() => onChange(value.filter(v => v.id !== item.id))}>Remove</button>
            </li>
          ))}
        </ul>
      )}
      <input id={id} type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Type a product or vendor name" autoComplete="off" />
      {matches.length > 0 && (
        <ul className="picker-matches">
          {matches.map(p => (
            <li key={p.id}>
              <button type="button" onClick={() => add(p.id)}>
                {p.name} <span className="muted">{p.vendor_name ?? p.vendor}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {query.trim() !== '' && matches.length === 0 && <p className="field-hint">No product matches.</p>}
    </div>
  );
}

export interface SingleProductPickerProps {
  products: IndexProduct[];
  value: string | null;
  onChange(next: string | null): void;
  label: string;
  /** Ids that cannot be chosen. */
  exclude?: readonly string[];
  hint?: string;
}

/** Search for one product. */
export function SingleProductPicker({ products, value, onChange, label, exclude = [], hint }: SingleProductPickerProps) {
  const id = useId();
  const [query, setQuery] = useState('');
  const chosen = value ? products.find(p => p.id === value) : undefined;
  const matches = query.trim() === ''
    ? []
    : products.filter(p => p.id !== value && !exclude.includes(p.id) && matchesSearch(p, query)).sort((a, b) => a.name.localeCompare(b.name)).slice(0, 8);

  return (
    <div className="field picker">
      <label htmlFor={id}>{label}</label>
      {value && (
        <ul className="picked">
          <li>
            <span className="picked-name">{chosen?.name ?? value} <span className="muted">{chosen ? (chosen.vendor_name ?? chosen.vendor) : '(not in the index)'}</span></span>
            <button type="button" className="button small" aria-label={`Clear ${chosen?.name ?? value}`} onClick={() => onChange(null)}>Clear</button>
          </li>
        </ul>
      )}
      <input id={id} type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Type a product or vendor name" autoComplete="off"
        aria-describedby={hint ? `${id}-hint` : undefined} />
      {hint && <p id={`${id}-hint`} className="field-hint">{hint}</p>}
      {matches.length > 0 && (
        <ul className="picker-matches">
          {matches.map(p => (
            <li key={p.id}>
              <button type="button" onClick={() => { onChange(p.id); setQuery(''); }}>
                {p.name} <span className="muted">{p.vendor_name ?? p.vendor}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {query.trim() !== '' && matches.length === 0 && <p className="field-hint">No product matches.</p>}
    </div>
  );
}
