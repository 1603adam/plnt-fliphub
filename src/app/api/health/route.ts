export const dynamic = "force-dynamic";
export async function GET() { return Response.json({ ok: true, project: "PLNT FlipHub 2.3.2", note: "Sandbox preview only. The application itself deploys to Cloudflare Workers (see DEPLOYMENT_CHECKLIST.md)." }); }
