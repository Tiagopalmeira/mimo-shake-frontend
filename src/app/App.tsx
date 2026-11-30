import { lazy, Suspense, useEffect } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { Loading } from '@/components/states';
import { LoginPage } from '@/features/auth/LoginPage';
import { PdvPage } from '@/features/pdv/PdvPage';
import { bootstrap, useAuth } from '@/lib/auth/session';
import { AdminLayout } from './AdminLayout';
import { GlobalBanners } from './GlobalBanners';
import { RequireAuth, RequirePerm } from './guards';
import { landingPath } from './nav';

const DashboardPage = lazy(() => import('@/features/dashboard/DashboardPage'));
const RelatorioDiaPage = lazy(() => import('@/features/relatorio/RelatorioDiaPage'));
const CaixaPage = lazy(() => import('@/features/caixa/CaixaPage'));
const ProdutosPage = lazy(() => import('@/features/produtos/ProdutosPage'));
const EstoquePage = lazy(() => import('@/features/estoque/EstoquePage'));
const ContasPagarPage = lazy(() => import('@/features/contas/ContasPagarPage'));
const SyncPage = lazy(() => import('@/features/sync/SyncPage'));
const UsuariosPage = lazy(() => import('@/features/usuarios/UsuariosPage'));
const ConfiguracoesPage = lazy(() => import('@/features/configuracoes/ConfiguracoesPage'));

function Home() {
  const user = useAuth((s) => s.user);
  return <Navigate to={landingPath(user)} replace />;
}

export function App() {
  useEffect(() => {
    void bootstrap();
  }, []);

  return (
    <>
      <Suspense fallback={<Loading />}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route
            path="/pdv"
            element={
              <RequireAuth>
                <RequirePerm perms={['sale.create']}>
                  <PdvPage />
                </RequirePerm>
              </RequireAuth>
            }
          />
          <Route
            element={
              <RequireAuth>
                <AdminLayout />
              </RequireAuth>
            }
          >
            <Route path="/dashboard" element={<RequirePerm perms={['reports.view']}><DashboardPage /></RequirePerm>} />
            <Route path="/relatorio" element={<RequirePerm perms={['reports.view']}><RelatorioDiaPage /></RequirePerm>} />
            <Route
              path="/caixa"
              element={<RequirePerm perms={['cash.open', 'cash.movement', 'cash.close', 'reports.view']}><CaixaPage /></RequirePerm>}
            />
            <Route path="/produtos" element={<RequirePerm perms={['catalog.manage']}><ProdutosPage /></RequirePerm>} />
            <Route path="/estoque" element={<RequirePerm perms={['stock.view']}><EstoquePage /></RequirePerm>} />
            <Route path="/contas" element={<RequirePerm perms={['payables.manage']}><ContasPagarPage /></RequirePerm>} />
            <Route path="/sincronizacao" element={<SyncPage />} />
            <Route path="/usuarios" element={<RequirePerm perms={['users.manage']}><UsuariosPage /></RequirePerm>} />
            <Route path="/configuracoes" element={<RequirePerm perms={['settings.manage']}><ConfiguracoesPage /></RequirePerm>} />
          </Route>
          <Route
            path="*"
            element={
              <RequireAuth>
                <Home />
              </RequireAuth>
            }
          />
        </Routes>
      </Suspense>
      <GlobalBanners />
    </>
  );
}
