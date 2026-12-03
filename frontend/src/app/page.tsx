"use client";

import { useState } from "react";
import Layout from "@/components/Layout";
import DashboardPage from "@/components/pages/DashboardPage";
import InstallationsPage from "@/components/pages/InstallationsPage";
import EquipmentPage from "@/components/pages/EquipmentPage";
import ReadingsPage from "@/components/pages/ReadingsPage";
import DiscoveryPage from "@/components/pages/DiscoveryPage";
import SimulationPage from "@/components/pages/SimulationPage";
import OptimizerPage from "@/components/pages/OptimizerPage";
import RecommendationsPage from "@/components/pages/RecommendationsPage";
import ReportsPage from "@/components/pages/ReportsPage";
import SettingsPage from "@/components/pages/SettingsPage";
import AboutPage from "@/components/pages/AboutPage";

/**
 * Single-page shell: the sidebar in Layout switches between the implemented
 * sections. Every menu item has a page here; an unknown path falls back to
 * the dashboard.
 */
export default function Home() {
  const [currentPage, setCurrentPage] = useState("/");

  const renderPage = () => {
    switch (currentPage) {
      case "/installations":
        return <InstallationsPage />;
      case "/equipment":
        return <EquipmentPage />;
      case "/readings":
        return <ReadingsPage />;
      case "/discovery":
        return <DiscoveryPage />;
      case "/simulation":
        return <SimulationPage />;
      case "/optimizer":
        return <OptimizerPage />;
      case "/recommendations":
        return <RecommendationsPage />;
      case "/reports":
        return <ReportsPage />;
      case "/settings":
        return <SettingsPage />;
      case "/about":
        return <AboutPage />;
      default:
        return <DashboardPage />;
    }
  };

  return (
    <Layout currentPage={currentPage} onPageChange={setCurrentPage}>
      {renderPage()}
    </Layout>
  );
}
