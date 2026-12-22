import { Link } from 'react-router-dom';
import { PageHeader } from '../components/ui.tsx';

export function NotFound({ what }: { what?: string }) {
  return (
    <>
      <PageHeader title="Not found" />
      <p>{what ?? 'This address does not match a screen of the app.'}</p>
      <p><Link to="/products" className="button">Go to products</Link></p>
    </>
  );
}
