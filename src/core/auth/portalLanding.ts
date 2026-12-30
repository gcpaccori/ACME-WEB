import { getAdminModuleById, getAdminModuleByPath, getEnabledAdminModules, getEntityRootsByModule } from '../admin/registry/moduleRegistry';
import { AppRoutes } from '../constants/routes';
import { PortalPermissions, PortalScopeType } from '../types';
import { canAccessAdminModule } from './portalAccess';

interface PortalLandingParams {
  currentScopeType?: PortalScopeType | null;
  currentMerchant?: { id: string } | null;
  currentBranch?: { id: string } | null;
  permissions?: PortalPermissions | null;
}

export function resolvePortalLandingRoute(params?: PortalLandingParams | null) {
  const defaultRoute = AppRoutes.portal.admin.root;

  if (!params?.currentScopeType || !params.permissions) {
    return defaultRoute;
  }

  const enabledModules = getEnabledAdminModules({
    scopeType: params.currentScopeType,
    hasMerchant: !!params.currentMerchant,
    hasBranch: !!params.currentBranch,
  }).filter((module) => canAccessAdminModule(module.id, params.permissions!));

  return enabledModules[0]?.route ?? defaultRoute;
}

const CATALOG_ROOT = '/portal/admin/catalog';

function cleanPath(pathname: string) {
  return pathname.replace(/\/+$/, '') || '/';
}

/** Modulo al que pertenece una ruta. Categorias y modificadores cuelgan de Catalogo aunque no compartan su ruta. */
function findModuleForPath(pathname: string) {
  const path = cleanPath(pathname);
  return path.startsWith(`${CATALOG_ROOT}/`) ? getAdminModuleById('catalog') ?? null : getAdminModuleByPath(path);
}

/** Identifica que esta mirando el usuario. En plataforma el negocio elegido no cambia lo que se ve. */
export function getPortalContextKey(params: PortalLandingParams) {
  if (!params.currentScopeType) return '';
  if (params.currentScopeType === 'platform') return 'platform';
  return [params.currentScopeType, params.currentMerchant?.id ?? '', params.currentBranch?.id ?? ''].join(':');
}

/**
 * A donde hay que mandar al usuario si la ruta actual no sirve para la capa y
 * el negocio elegidos, o null si puede quedarse.
 *
 * Con `contextChanged` (acaba de cambiar de capa, negocio o sucursal) se queda
 * en el mismo modulo si existe ahi, pero en su lista: la ficha abierta es del
 * negocio anterior.
 */
export function resolvePortalRedirect(params: PortalLandingParams, pathname: string, contextChanged: boolean) {
  const path = cleanPath(pathname);
  const root = AppRoutes.portal.admin.root;
  if (!path.startsWith(`${root}/`) || !params.currentScopeType || !params.permissions) return null;

  const module = findModuleForPath(path);
  // Ruta sin modulo: la resuelve el router.
  if (!module) return null;

  const isAvailable =
    getEnabledAdminModules({
      scopeType: params.currentScopeType,
      hasMerchant: !!params.currentMerchant,
      hasBranch: !!params.currentBranch,
    }).some((item) => item.id === module.id) && canAccessAdminModule(module.id, params.permissions);

  if (!isAvailable) {
    // Yape, Reparto y Sistema enlazan a la ficha de un pedido, y de ahi a sus
    // mensajes, desde plataforma. Esos enlaces tienen que seguir abriendo.
    const isLinkedAcrossScopes = module.id === 'orders' || module.id === 'messages';
    if (!contextChanged && isLinkedAcrossScopes) return null;
    return resolvePortalLandingRoute(params);
  }

  if (!contextChanged) return null;
  const isListRoute = path === module.route || getEntityRootsByModule(module.id).some((entity) => entity.listRoute === path);
  return isListRoute ? null : module.route;
}
