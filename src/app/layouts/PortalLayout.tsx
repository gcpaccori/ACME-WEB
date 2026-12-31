import { Fragment, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { getPortalContextKey, resolvePortalLandingRoute, resolvePortalRedirect } from '../../core/auth/portalLanding';
import { getScopeLabel } from '../../core/auth/portalAccess';
import { AppRoutes } from '../../core/constants/routes';
import { PortalContext } from '../../modules/auth/session/PortalContext';
import { PortalSidebar } from './PortalSidebar';
import { PortalHeader } from './PortalHeader';
import { ChatNotifier } from '../../modules/portal/admin/messages/ChatNotifier';
import { IncomingOrderAlert } from '../../modules/portal/orders/IncomingOrderAlert';
import { PromoOfferProvider } from '../../modules/portal/promo-offer/PromoOfferProvider';
import { PortalErrorBoundary } from '../../components/shared/PortalErrorBoundary';

export function PortalLayout() {
  const portal = useContext(PortalContext);
  const navigate = useNavigate();
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [isMinimized, setIsMinimized] = useState(() => {
    return localStorage.getItem('acme-portal-sidebar-minimized') === 'true';
  });

  const toggleMinimize = () => {
    setIsMinimized((prev) => {
      const newState = !prev;
      localStorage.setItem('acme-portal-sidebar-minimized', String(newState));
      return newState;
    });
  };

  const landingRoute = useMemo(
    () => resolvePortalLandingRoute(portal),
    [portal.currentScopeType, portal.currentMerchant, portal.currentBranch, portal.permissions]
  );

  const contextKey = getPortalContextKey(portal);
  const lastContextKey = useRef<string | null>(null);

  const isBusinessScope = portal.currentScopeType === 'business';
  const isBranchScope = portal.currentScopeType === 'branch';
  const showMerchantSelector = (isBusinessScope || isBranchScope) && portal.businessAssignments.length > 0;
  const showBranchSelector = isBranchScope && !!portal.currentMerchant && portal.branches.length > 0;
  const needsMerchantSelection = (isBusinessScope || isBranchScope) && !portal.currentMerchant && portal.businessAssignments.length > 0;
  const needsBranchSelection = isBranchScope && !!portal.currentMerchant && !portal.currentBranch && portal.branches.length > 0;

  useEffect(() => {
    if (location.pathname === AppRoutes.portal.dashboard && landingRoute !== AppRoutes.portal.dashboard) {
      navigate(landingRoute, { replace: true });
      return;
    }

    // Mientras carga la sesion los permisos estan vacios: todavia no se decide nada.
    if (portal.isLoading || !portal.sessionUserId || portal.mustChangePassword || !portal.isAccountActive) {
      return;
    }

    const contextChanged = lastContextKey.current !== null && lastContextKey.current !== contextKey;
    lastContextKey.current = contextKey;

    const redirectTo = resolvePortalRedirect(portal, location.pathname, contextChanged);
    if (redirectTo) {
      navigate(redirectTo, { replace: true });
    } else if (contextChanged && location.search) {
      // Los filtros de la direccion (un pedido, un chat) eran del negocio anterior.
      navigate(location.pathname, { replace: true });
    }
  }, [portal, contextKey, landingRoute, location.pathname, location.search, navigate]);

  const toggleSidebar = () => setSidebarOpen((prev) => !prev);
  const closeSidebar = () => setSidebarOpen(false);

  const hasContextBar = showMerchantSelector || showBranchSelector || portal.availableScopeTypes.length > 1;

  return (
    <PromoOfferProvider>
    <div className={`portal-shell ${sidebarOpen ? 'portal-shell--sidebarOpen' : ''} ${isMinimized ? 'portal-shell--minimized' : ''}`}>
      {/* Mobile overlay */}
      <div className="portal-overlay" onClick={closeSidebar} />

      {/* Sidebar */}
      <PortalSidebar onItemClick={closeSidebar} isMinimized={isMinimized} onToggleMinimize={toggleMinimize} />

      {/* Main area */}
      <div className="portal-main-area">
        {/* Top header, con los selectores de capa / negocio / sucursal */}
        <PortalHeader
          onMenuClick={toggleSidebar}
          selectors={hasContextBar ? (
          <div className="portal-context-bar">
            {portal.availableScopeTypes.length > 1 && (
              <div className="portal-context-bar__scope-pills">
                {portal.availableScopeTypes.map((scopeType) => (
                  <button
                    key={scopeType}
                    type="button"
                    onClick={() => portal.setCurrentScopeType(scopeType)}
                    className={`portal-context-bar__scope-btn ${portal.currentScopeType === scopeType ? 'portal-context-bar__scope-btn--active' : ''}`}
                  >
                    {getScopeLabel(scopeType)}
                  </button>
                ))}
              </div>
            )}

            {(showMerchantSelector || showBranchSelector) && portal.availableScopeTypes.length > 1 && (
              <div className="portal-context-bar__divider" />
            )}

            {showMerchantSelector && (
              <select
                value={portal.currentMerchant?.id ?? ''}
                onChange={(e) => portal.setCurrentMerchantId(e.target.value)}
                className="portal-context-select"
              >
                <option value="">Selecciona un negocio</option>
                {portal.businessAssignments.map((assignment) => (
                  <option key={assignment.merchant.id} value={assignment.merchant.id}>
                    {assignment.merchant.name}
                  </option>
                ))}
              </select>
            )}

            {showBranchSelector && (
              <select
                value={portal.currentBranch?.id ?? ''}
                onChange={(e) => portal.setCurrentBranchId(e.target.value)}
                className="portal-context-select"
              >
                <option value="">Selecciona una sucursal</option>
                {portal.branches.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.name}
                  </option>
                ))}
              </select>
            )}
          </div>
          ) : null}
        />

        {/* Scrollable content area */}
        <div className="portal-scroll-area">
          <main className="portal-content">
            {needsMerchantSelection ? (
              <section className="portal-emptyState">
                <strong>Selecciona un negocio para continuar</strong>
                <span>
                  En capa {getScopeLabel(portal.currentScopeType).toLowerCase()} debes elegir un comercio desde el selector superior antes de acceder a los módulos.
                </span>
              </section>
            ) : null}

            {needsBranchSelection ? (
              <section className="portal-emptyState">
                <strong>Selecciona una sucursal</strong>
                <span>Esta capa necesita una sucursal operativa antes de mostrar pedidos, turno y estado local.</span>
              </section>
            ) : null}

            {!needsMerchantSelection && !needsBranchSelection && (
              <PortalErrorBoundary resetKey={`${contextKey}|${location.pathname}`}>
                {/* La clave vuelve a montar la pagina al cambiar de capa, negocio o
                    sucursal: asi no quedan datos, pestanas ni errores del anterior,
                    ni una respuesta lenta suya pisa lo del nuevo. */}
                <Fragment key={contextKey}>
                  <Outlet />
                </Fragment>
              </PortalErrorBoundary>
            )}
          </main>
        </div>
      </div>

      {/* Va al final y por encima de todo: el local tiene que ver el pedido
          esté en el módulo que esté. */}
      <IncomingOrderAlert />
      <ChatNotifier />
    </div>
    </PromoOfferProvider>
  );
}
