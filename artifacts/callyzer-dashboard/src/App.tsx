import { Switch, Route, Router as WouterRouter } from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AnalysisNotifierProvider } from "@/contexts/AnalysisNotifierContext";
import NotFound from "@/pages/not-found";
import DashboardPage from "@/pages/dashboard";
import CallsPage from "@/pages/calls";
import MissedPage from "@/pages/missed";
import ContactsPage from "@/pages/contacts";
import AnalyticsPage from "@/pages/analytics";
import DevicesPage from "@/pages/devices";
import RecordingAnalysisPage from "@/pages/recording-analysis";
import CustomerPage from "@/pages/customer";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: 1,
    },
  },
});

function Router() {
  return (
    <Switch>
      <Route path="/" component={DashboardPage} />
      <Route path="/calls" component={CallsPage} />
      <Route path="/missed" component={MissedPage} />
      <Route path="/contacts" component={ContactsPage} />
      <Route path="/analytics" component={AnalyticsPage} />
      <Route path="/devices" component={DevicesPage} />
      <Route path="/recording-analysis" component={RecordingAnalysisPage} />
      <Route path="/customer/:phone" component={CustomerPage} />
      <Route component={NotFound} />
    </Switch>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, "")}>
          <AnalysisNotifierProvider>
            <Router />
          </AnalysisNotifierProvider>
        </WouterRouter>
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
