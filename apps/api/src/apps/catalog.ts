/** Apps with an official MCP server that lets any client in. Others are reached through Composio or added by address. */
import type { AppType } from "@thirdeye/contract/apps";

export interface KnownApp extends AppType {
  address: string;
  /** Header for a pasted key, when it isn't "Authorization: Bearer …". */
  header?: string;
}

type Extra = Partial<Pick<KnownApp, "sign_in" | "key_url" | "key_steps" | "header" | "color" | "logo" | "featured">>;
const app = (id: string, name: string, blurb: string, address: string, extra: Extra = {}): KnownApp => ({
  id, name, blurb, address, logo: id, color: "", sign_in: "browser", key_url: "", key_steps: [], multiple: true, featured: false, ...extra,
});

export const CATALOG: KnownApp[] = [
  app("composio", "Composio", "Gmail, Outlook, Slack, Sheets, LinkedIn and a thousand more, through one account.", "https://connect.composio.dev/mcp", {
    featured: true, header: "x-consumer-api-key", key_url: "https://dashboard.composio.dev",
    key_steps: ["Open your Composio dashboard", "Go to Sessions & API Key", "Copy the consumer key"],
  }),
  app("notion", "Notion", "Read and write your pages and databases.", "https://mcp.notion.com/mcp"),
  app("github", "GitHub", "Code, issues, pull requests and releases.", "https://api.githubcopilot.com/mcp/", {
    sign_in: "key", key_url: "https://github.com/settings/personal-access-tokens/new",
    key_steps: ["Give it a name and choose how long it lasts", "Pick the repositories and what it may do", "Generate it and copy it"],
  }),
  app("todoist", "Todoist", "Your tasks and projects.", "https://ai.todoist.net/mcp"),
  app("linear", "Linear", "Issues, projects and comments.", "https://mcp.linear.app/mcp"),
  app("canva", "Canva", "Find, make and export designs.", "https://mcp.canva.com/mcp"),
  app("calendly", "Calendly", "Bookings and free times.", "https://mcp.calendly.com"),
  app("stripe", "Stripe", "Payments, customers and invoices.", "https://mcp.stripe.com"),
  app("atlassian", "Atlassian", "Jira and Confluence.", "https://mcp.atlassian.com/v1/mcp"),
  app("clickup", "ClickUp", "Tasks, docs and time.", "https://mcp.clickup.com/mcp"),
  app("monday", "monday.com", "Boards, items and updates.", "https://mcp.monday.com/mcp", { color: "#ff3d57" }),
  app("airtable", "Airtable", "Your bases and records.", "https://mcp.airtable.com/mcp"),
  app("miro", "Miro", "Read and add to your boards.", "https://mcp.miro.com"),
  app("dropbox", "Dropbox", "Find and read your files.", "https://mcp.dropbox.com/mcp"),
  app("granola", "Granola", "What was said in your meetings.", "https://mcp.granola.ai/mcp", { color: "#7a8b3c" }),
  app("fireflies", "Fireflies", "Notes and words of your calls.", "https://api.fireflies.ai/mcp", { color: "#8b3cf7" }),
  app("gamma", "Gamma", "Make slides and pages.", "https://mcp.gamma.app/mcp", { color: "#7b2ff7" }),
  app("buffer", "Buffer", "Plan and see your social posts.", "https://mcp.buffer.com/mcp"),
  app("zapier", "Zapier", "Start the zaps you allow.", "https://mcp.zapier.com/api/mcp/mcp"),
  app("sentry", "Sentry", "Errors in your apps.", "https://mcp.sentry.dev/mcp"),
  app("cloudflare", "Cloudflare", "Domains, workers and settings.", "https://mcp.cloudflare.com/mcp"),
  app("supabase", "Supabase", "Databases, users and logs.", "https://mcp.supabase.com/mcp"),
  app("neon", "Neon", "Postgres databases.", "https://mcp.neon.tech/mcp", { color: "#12b886" }),
  app("netlify", "Netlify", "Sites and deploys.", "https://netlify-mcp.netlify.app/mcp"),
  app("gitlab", "GitLab", "Code, issues and merge requests.", "https://gitlab.com/api/v4/mcp"),
  app("posthog", "PostHog", "How people use your product.", "https://mcp.posthog.com/mcp", { color: "#f54e00" }),
  app("mixpanel", "Mixpanel", "Numbers about your users.", "https://mcp.mixpanel.com/mcp", { color: "#7856ff" }),
  app("intercom", "Intercom", "Conversations with customers.", "https://mcp.intercom.com/mcp"),
  app("attio", "Attio", "People, companies and deals.", "https://mcp.attio.com/mcp", { color: "#266df0" }),
  app("close", "Close", "Leads, calls and deals.", "https://mcp.close.com/mcp", { color: "#1463ff" }),
  app("paypal", "PayPal", "Invoices, orders and payments.", "https://mcp.paypal.com/mcp"),
  app("square", "Square", "Sales, items and customers.", "https://mcp.squareup.com/mcp", { color: "#1f2328" }),
  app("webflow", "Webflow", "Pages and content of your sites.", "https://mcp.webflow.com/mcp"),
  app("wix", "Wix", "Your Wix sites and shops.", "https://mcp.wix.com/mcp"),
  app("jotform", "Jotform", "Forms and answers.", "https://mcp.jotform.com/mcp", { color: "#ff6100" }),
  app("cloudinary", "Cloudinary", "Pictures and videos you store there.", "https://asset-management.mcp.cloudinary.com/mcp", { color: "#3448c5" }),
  app("apify", "Apify", "Collect data from websites.", "https://mcp.apify.com", { color: "#1f9d55" }),
  app("exa", "Exa", "Search the web. Works without an account.", "https://mcp.exa.ai/mcp", { sign_in: "none", color: "#1f40ed" }),
  app("firecrawl", "Firecrawl", "Read whole websites. Works without an account.", "https://mcp.firecrawl.dev/mcp", { sign_in: "none", color: "#fa5d19" }),
  app("context7", "Context7", "Up-to-date manuals for code. No account needed.", "https://mcp.context7.com/mcp", { sign_in: "none", color: "#0b8a6b" }),
  app("huggingface", "Hugging Face", "Models, data and papers. No account needed.", "https://huggingface.co/mcp", { sign_in: "none" }),
  app("microsoft-learn", "Microsoft Learn", "Microsoft's manuals. No account needed.", "https://learn.microsoft.com/api/mcp", { sign_in: "none", logo: "windows" }),
];

export const types: AppType[] = CATALOG.map(({ address: _address, header: _header, ...type }) => type);
