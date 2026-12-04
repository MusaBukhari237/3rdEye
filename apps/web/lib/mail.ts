// What to tell someone before they type an email password.

export interface MailHint {
  text: string;
  password: string;
  link?: string;
  url?: string;
  /** The password is shown in groups with spaces that must be dropped. */
  groups?: boolean;
}

export function mailHint(email: string): MailHint | null {
  const domain = email.trim().toLowerCase().split("@")[1] ?? "";
  if (!domain.includes(".")) return null;
  if (/^(gmail|googlemail)\.com$/.test(domain)) {
    return {
      text: "Gmail needs an app password, not your normal one. Two-step sign-in has to be on.",
      password: "App password (16 letters)",
      link: "Make one at Google",
      url: "https://myaccount.google.com/apppasswords",
      groups: true,
    };
  }
  if (/^(outlook|hotmail|live|msn)\./.test(domain)) {
    return {
      text: "Microsoft no longer lets apps read personal Outlook mail with a password. Forward it to an inbox that is connected here.",
      password: "Password",
      link: "Set up forwarding",
      url: "https://outlook.live.com/mail/0/options/mail/forwarding",
    };
  }
  if (/^(yahoo|ymail|aol)\./.test(domain) || /^(icloud|me|mac)\.com$/.test(domain)) {
    return { text: "This provider needs an app password, made in your account’s security settings.", password: "App password" };
  }
  return null;
}
