import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

/**
 * Protects authenticated routes (e.g. /profile) without blocking guest analysis routes.
 */
export default function ProtectedRoute({ children }) {
  const location = useLocation();
  const { isAuthenticated, loading } = useAuth();

  if (loading) {
    return (
      <div className="vg-page-bg text-white flex items-center justify-center px-4">
        <div className="glass-card p-8 text-center">
          <div className="relative h-12 w-12 mx-auto mb-4">
            <div className="relative h-12 w-12 rounded-full border-4 border-white/15 border-t-brand-400 animate-spin" />
          </div>
          <p className="text-white/80 text-sm">Verifying session...</p>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <Navigate
        to="/login"
        replace
        state={{ from: location.pathname, authRequired: true }}
      />
    );
  }

  return children;
}
