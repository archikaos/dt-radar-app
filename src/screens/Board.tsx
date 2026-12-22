import { Link, useSearchParams } from 'react-router-dom';
import { Empty, PageHeader } from '../components/ui.tsx';
import { STATUS_GROUPS } from '../lib/format.ts';
import { useApp } from '../state/store.tsx';

export function Board() {
  const { index } = useApp();
  const [params, setParams] = useSearchParams();
  if (!index) return null;
  const type = params.get('type') ?? '';
  const types = index.taxonomy?.types ?? [];
  const statuses = index.taxonomy?.statuses ?? [];
  const products = index.products.filter(p => type === '' || p.type === type).sort((a, b) => a.name.localeCompare(b.name));
  const knownStatus = new Set(statuses.map(s => s.id));
  const orphans = products.filter(p => !knownStatus.has(p.status));
  const groups = [
    ...STATUS_GROUPS,
    ...[...new Set(statuses.map(s => s.group))].filter(g => !STATUS_GROUPS.some(k => k.id === g)).map(g => ({ id: g, label: g })),
  ];

  return (
    <>
      <PageHeader title="Board">
        <label className="inline-filter">Type
          <select value={type} onChange={e => setParams(e.target.value ? { type: e.target.value } : {}, { replace: true })}>
            <option value="">All types</option>
            {types.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}
          </select>
        </label>
      </PageHeader>
      {statuses.length === 0 && <Empty>The index has no taxonomy, so statuses cannot be grouped.</Empty>}
      <div className="board">
        {groups.map(group => {
          const inGroup = statuses.filter(s => s.group === group.id);
          if (inGroup.length === 0) return null;
          const total = products.filter(p => inGroup.some(s => s.id === p.status)).length;
          return (
            <section key={group.id} className={`board-column status-${group.id}`} aria-labelledby={`board-${group.id}`}>
              <h2 id={`board-${group.id}`}>{group.label} <span className="muted">{total}</span></h2>
              {inGroup.map(status => {
                const items = products.filter(p => p.status === status.id);
                return (
                  <div key={status.id} className="board-status">
                    <h3 title={status.meaning || undefined}>
                      <Link to={`/products?status=${encodeURIComponent(status.id)}${type ? `&type=${encodeURIComponent(type)}` : ''}`}>{status.label}</Link> <span className="muted">{items.length}</span>
                    </h3>
                    {items.length > 0 && (
                      <ul className="board-chips">
                        {items.map(p => <li key={p.id}><Link to={`/products/${encodeURIComponent(p.id)}`} className="board-chip">{p.name}</Link></li>)}
                      </ul>
                    )}
                  </div>
                );
              })}
            </section>
          );
        })}
      </div>
      {orphans.length > 0 && (
        <section>
          <h2>Status not in the taxonomy <span className="muted">{orphans.length}</span></h2>
          <ul className="board-chips">
            {orphans.map(p => <li key={p.id}><Link to={`/products/${encodeURIComponent(p.id)}`} className="board-chip">{p.name} ({p.status})</Link></li>)}
          </ul>
        </section>
      )}
    </>
  );
}
