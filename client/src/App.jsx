import { Navigate, Route, Routes } from "react-router-dom";
import { useEffect } from "react";
import { useAuthStore } from "./store/authStore";
import { authService } from "./services/authService";
import { useThemeStore } from "./store/themeStore";
import ThemeToggle from "./components/ThemeToggle";
import { ToastProvider } from "./components/Toast";
import ProtectedRoute from "./components/ProtectedRoute";
import LandingPage from "./pages/LandingPage";
import LoginPage from "./pages/LoginPage";
import SignupPage from "./pages/SignupPage";
import DashboardPage from "./pages/DashboardPage";
import MatchCentrePage from "./pages/MatchCentrePage";

function App() {
  const { token, setUser, setLoading, logout } = useAuthStore();
  const theme = useThemeStore((state) => state.theme);

  useEffect(() => {
    document.body.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    let active = true;
    if (!token) {
      setLoading(false);
      return () => { active = false; };
    }
    authService.me()
      .then(({ user }) => { if (active) setUser(user); })
      .catch(() => { if (active) logout(); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [token, logout, setLoading, setUser]);

  return (
    <ToastProvider>
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/login" element={<><ThemeToggle floating /><LoginPage /></>} />
        <Route path="/signup" element={<><ThemeToggle floating /><SignupPage /></>} />
        <Route
          path="/dashboard"
          element={<ProtectedRoute><DashboardPage /></ProtectedRoute>}
        />
        <Route
          path="/matches/:matchId"
          element={<ProtectedRoute><MatchCentrePage /></ProtectedRoute>}
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </ToastProvider>
  );
}

export default App;
