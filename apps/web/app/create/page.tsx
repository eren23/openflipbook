import { notFound } from "next/navigation";
import { createStudioEnabled } from "@/lib/create-studio-enabled";
import CreatePage from "./CreatePage";

export default function Page() {
  if (!createStudioEnabled()) notFound();
  return <CreatePage />;
}
