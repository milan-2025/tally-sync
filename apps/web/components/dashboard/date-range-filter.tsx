"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

export function DateRangeFilter() {
  const router = useRouter();
  const searchParams = useSearchParams();
  
  const [from, setFrom] = useState(searchParams.get("from") || "");
  const [to, setTo] = useState(searchParams.get("to") || "");

  useEffect(() => {
    setFrom(searchParams.get("from") || "");
    setTo(searchParams.get("to") || "");
  }, [searchParams]);

  const applyFilter = (e: React.FormEvent) => {
    e.preventDefault();
    const params = new URLSearchParams(searchParams.toString());
    if (from) params.set("from", from);
    else params.delete("from");
    
    if (to) params.set("to", to);
    else params.delete("to");
    
    router.push(`?${params.toString()}`);
  };

  const clearFilter = () => {
    setFrom("");
    setTo("");
    const params = new URLSearchParams(searchParams.toString());
    params.delete("from");
    params.delete("to");
    router.push(`?${params.toString()}`);
  };

  return (
    <form onSubmit={applyFilter} className="flex items-center gap-2 text-sm">
      <div className="flex items-center gap-1">
        <Input 
          type="date" 
          value={from} 
          onChange={(e) => setFrom(e.target.value)}
          className="h-8 w-[130px] px-2 py-1 text-xs" 
        />
        <span className="text-muted-foreground text-xs">to</span>
        <Input 
          type="date" 
          value={to} 
          onChange={(e) => setTo(e.target.value)}
          className="h-8 w-[130px] px-2 py-1 text-xs" 
        />
      </div>
      <Button type="submit" size="sm" variant="secondary" className="h-8 px-3 text-xs">
        Apply
      </Button>
      {(from || to) && (
        <Button type="button" size="sm" variant="ghost" onClick={clearFilter} className="h-8 px-2 text-xs text-muted-foreground">
          Clear
        </Button>
      )}
    </form>
  );
}
