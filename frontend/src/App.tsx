import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import Layout from "./components/Layout";
import Repositories from "./views/Repositories";
import Lifecycle from "./views/Lifecycle";
import SystemStatus from "./views/SystemStatus";
import Entry from "./views/Entry";
import RunDetails from "./views/RunDetails";
import { readStorage } from "./runSelection";

function Home() {
  if (!readStorage("entered")) return <Navigate to="/welcome" replace />;
  return <Lifecycle />;
}

function RedirectKeepingSelection({ to }: { to: string }) {
  const location = useLocation();
  return <Navigate to={{ pathname: to, search: location.search }} replace />;
}

export default function App() {
  return (
    <Routes>
      <Route path="welcome" element={<Entry />} />
      <Route element={<Layout />}>
        <Route index element={<Home />} />
        <Route path="lifecycle" element={<Lifecycle />} />
        <Route path="release/overview" element={<RunDetails section="overview" />} />
        <Route path="release/components" element={<RunDetails section="components" />} />
        <Route path="release/tools" element={<RunDetails section="tools" />} />
        <Route path="release/evaluation" element={<RunDetails section="evaluation" />} />
        <Route path="release/evidence" element={<RunDetails section="evidence" />} />
        <Route path="release/issues" element={<RunDetails section="issues" />} />
        <Route path="release/record" element={<RunDetails section="record" />} />
        <Route path="overview" element={<RedirectKeepingSelection to="/release/overview" />} />
        <Route path="components" element={<RedirectKeepingSelection to="/release/components" />} />
        <Route path="tools" element={<RedirectKeepingSelection to="/release/tools" />} />
        <Route path="evaluation" element={<RedirectKeepingSelection to="/release/evaluation" />} />
        <Route path="evidence" element={<RedirectKeepingSelection to="/release/evidence" />} />
        <Route path="record" element={<RedirectKeepingSelection to="/release/record" />} />
        <Route path="repositories" element={<Repositories />} />
        <Route path="system" element={<SystemStatus />} />
        <Route path="*" element={<Lifecycle />} />
      </Route>
    </Routes>
  );
}
