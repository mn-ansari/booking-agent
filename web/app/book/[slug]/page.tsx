import Customer from "../../../components/Customer";
import { WorkspaceTheme } from "../../../components/WorkspaceTheme";
import "./reception.css";
export default async function Page({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  return <WorkspaceTheme><Customer slug={(await params).slug} /></WorkspaceTheme>;
}
