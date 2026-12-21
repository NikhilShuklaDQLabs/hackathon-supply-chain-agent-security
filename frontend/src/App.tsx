import { Route, Routes } from "react-router-dom";
import Layout from "./components/Layout";
import Overview from "./pages/Overview";
import Components from "./pages/Components";
import Tools from "./pages/Tools";
import Evaluation from "./pages/Evaluation";
import Evidence from "./pages/Evidence";
import Record from "./pages/Record";
import Repositories from "./pages/Repositories";

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Overview />} />
        <Route path="components" element={<Components />} />
        <Route path="tools" element={<Tools />} />
        <Route path="evaluation" element={<Evaluation />} />
        <Route path="evidence" element={<Evidence />} />
        <Route path="record" element={<Record />} />
        <Route path="repositories" element={<Repositories />} />
        <Route path="*" element={<Overview />} />
      </Route>
    </Routes>
  );
}
