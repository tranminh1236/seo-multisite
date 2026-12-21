import { useEffect } from "preact/hooks";
import { AppNav, embedded, reportLocation } from "@clawnify/app/client";
import { StandaloneNav } from "./components/standalone-nav";
import { AppContext } from "./context";
import { useAppState } from "./hooks/use-app";
import { useRouter } from "./hooks/use-router";
import { ErrorBanner } from "./components/error-banner";
import { Research } from "./components/research";
import { Produce } from "./components/produce";
import { Publish } from "./components/publish";
import { Measure } from "./components/measure";
import { Optimize } from "./components/optimize";
import { Videos } from "./components/videos";
import { Backlinks } from "./components/backlinks";
import { Composer } from "./components/composer";
import { PageSkeleton } from "./components/ui";

export function App() {
  const appState = useAppState();
  const { view, editId, navigate } = useRouter();

  const renderStage = () => {
    switch (view) {
      case "videos": return <Videos />;
      case "backlinks": return <Backlinks />;
      case "research": return <Research navigate={navigate} />;
      case "publish": return <Publish navigate={navigate} />;
      case "measure": return <Measure navigate={navigate} />;
      case "optimize": return <Optimize navigate={navigate} />;
      case "compose": return <Composer editId={editId} navigate={navigate} />;
      default: return <Produce navigate={navigate} />;
    }
  };

  const activeStage = view === "compose" ? "produce" : view;

  // Report every route (including /compose/:id) so a dashboard reload reopens it.
  useEffect(() => {
    reportLocation(window.location.pathname + window.location.search);
  }, [view, editId]);

  return (
    <AppContext.Provider value={appState}>
      {/* One <AppNav>: inside Clawnify the dashboard draws this navigation,
          and anywhere else the SDK draws it as the app's sidebar (a rail at
          768px and up, a strip above the page below it). */}
      <div class="flex h-dvh flex-col overflow-hidden md:flex-row">
        {embedded ? <AppNav title="SEO" icon="search" active={activeStage} groups={HOST_NAV}
          onNavigate={(item) => navigate(item.href!)} /> :
          <StandaloneNav items={HOST_NAV[0].items} active={activeStage} navigate={navigate} />}
        <main class="min-h-0 min-w-0 flex-1 overflow-y-auto bg-background">
          {appState.loading ? <PageSkeleton /> : renderStage()}
        </main>
      </div>
      <ErrorBanner />
    </AppContext.Provider>
  );
}

// Pipeline order; Produce is the app's home ("/"), opened from the app name.
const HOST_NAV = [{ items: [
  { id: "research", label: "Nghiên cứu", icon: "search", href: "/research" },
  { id: "videos", label: "Video", icon: "video", href: "/videos" },
  { id: "produce", label: "Soạn bài", icon: "sparkles", href: "/produce", home: true },
  { id: "publish", label: "Đăng bài", icon: "send", href: "/publish" },
  { id: "measure", label: "Đo lường", icon: "bar-chart-3", href: "/measure" },
  { id: "backlinks", label: "Liên kết ngược", icon: "link", href: "/backlinks" },
  { id: "optimize", label: "Tối ưu", icon: "zap", href: "/optimize" },
] }];
