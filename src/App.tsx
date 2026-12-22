import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Layout } from './components/Layout.tsx';
import { ErrorBoundary } from './components/ui.tsx';
import { AddNote } from './screens/AddNote.tsx';
import { Board } from './screens/Board.tsx';
import { ChangeStatus } from './screens/ChangeStatus.tsx';
import { Compare } from './screens/Compare.tsx';
import { Connect } from './screens/Connect.tsx';
import { Duplicates } from './screens/Duplicates.tsx';
import { EditComparison } from './screens/EditComparison.tsx';
import { EditProduct } from './screens/EditProduct.tsx';
import { Inbox } from './screens/Inbox.tsx';
import { MergeProduct } from './screens/MergeProduct.tsx';
import { NewProduct } from './screens/NewProduct.tsx';
import { NotFound } from './screens/NotFound.tsx';
import { ProductDetail } from './screens/ProductDetail.tsx';
import { Products } from './screens/Products.tsx';
import { ReviewBranch, ReviewQueue } from './screens/Review.tsx';
import { Settings } from './screens/Settings.tsx';
import { useApp } from './state/store.tsx';

function RequireConnection() {
  const { client } = useApp();
  const location = useLocation();
  if (!client) return <Navigate to="/connect" replace state={{ from: `${location.pathname}${location.search}` }} />;
  return <Layout />;
}

export function App() {
  return (
    <ErrorBoundary>
      <Routes>
        <Route path="/connect" element={<Connect />} />
        <Route element={<RequireConnection />}>
          <Route index element={<Navigate to="/products" replace />} />
          <Route path="/products" element={<Products />} />
          <Route path="/products/:id" element={<ProductDetail />} />
          <Route path="/products/:id/status" element={<ChangeStatus />} />
          <Route path="/products/:id/edit" element={<EditProduct />} />
          <Route path="/products/:id/merge" element={<MergeProduct />} />
          <Route path="/compare" element={<Compare />} />
          <Route path="/compare/new" element={<EditComparison />} />
          <Route path="/compare/:id/edit" element={<EditComparison />} />
          <Route path="/notes/new" element={<AddNote />} />
          <Route path="/new" element={<NewProduct />} />
          <Route path="/review" element={<ReviewQueue />} />
          <Route path="/review/branch" element={<ReviewBranch />} />
          <Route path="/inbox" element={<Inbox />} />
          <Route path="/board" element={<Board />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/duplicates" element={<Duplicates />} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </ErrorBoundary>
  );
}
