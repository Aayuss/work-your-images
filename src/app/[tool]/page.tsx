"use client";

import Home from "../page";
import { useParams } from "next/navigation";

export default function ToolPage() {
  const params = useParams<{ tool: string }>();
  return <Home key={params.tool} />;
}
