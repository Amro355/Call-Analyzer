import { createContext, useContext, useState, useRef, useEffect, ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "@/hooks/use-toast";

interface AnalysisItem {
  id: number;
  filename: string | null;
  status: "pending" | "done" | "failed";
}

interface AnalysisNotifierContextType {
  newlyCompletedCount: number;
  clearNewlyCompleted: () => void;
}

const AnalysisNotifierContext = createContext<AnalysisNotifierContextType>({
  newlyCompletedCount: 0,
  clearNewlyCompleted: () => {},
});

export function useAnalysisNotifier() {
  return useContext(AnalysisNotifierContext);
}

async function fetchAnalysesForNotifier(): Promise<AnalysisItem[]> {
  const res = await fetch("/api/analysis");
  if (!res.ok) return [];
  return res.json();
}

export function AnalysisNotifierProvider({ children }: { children: ReactNode }) {
  const [newlyCompletedCount, setNewlyCompletedCount] = useState(0);
  const prevStatuses = useRef<Map<number, string>>(new Map());

  const { data: analyses = [] } = useQuery({
    queryKey: ["analyses"],
    queryFn: fetchAnalysesForNotifier,
    refetchInterval: 5000,
    staleTime: 0,
  });

  useEffect(() => {
    const current = prevStatuses.current;
    analyses.forEach((item) => {
      const prev = current.get(item.id);
      if (prev === "pending" && item.status !== "pending") {
        if (item.status === "done") {
          setNewlyCompletedCount((c) => c + 1);
          toast({
            title: "اكتمل التحليل",
            description: item.filename ?? "تسجيل صوتي",
          });
        } else if (item.status === "failed") {
          toast({
            title: "فشل التحليل",
            description: item.filename ?? "تسجيل صوتي",
            variant: "destructive",
          });
        }
      }
      current.set(item.id, item.status);
    });
  }, [analyses]);

  const clearNewlyCompleted = () => setNewlyCompletedCount(0);

  return (
    <AnalysisNotifierContext.Provider value={{ newlyCompletedCount, clearNewlyCompleted }}>
      {children}
    </AnalysisNotifierContext.Provider>
  );
}
