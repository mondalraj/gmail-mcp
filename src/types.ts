export interface EmailMetadata {
  id: string;
  threadId: string;
  subject: string;
  from: string;
  date: string;
  labelIds: string[];
  category: string;
}

export interface EmailFull extends EmailMetadata {
  body: string;
  snippet: string;
}

export interface NewsletterEmail extends EmailFull {
  newsletterUrl?: string;
}

export interface EmailListResult {
  emails: EmailMetadata[];
  nextPageToken?: string;
  resultSizeEstimate: number;
}

export interface NewsletterListResult {
  newsletters: NewsletterEmail[];
  nextPageToken?: string;
  resultSizeEstimate: number;
}

export interface LabelInfo {
  id: string;
  name: string;
  type: string;
  messagesTotal: number;
  messagesUnread: number;
}

export interface ProfileInfo {
  emailAddress: string;
  messagesTotal: number;
  threadsTotal: number;
  historyId: string;
}

// Gmail category label ID → human-readable name
export const CATEGORY_MAP: Record<string, string> = {
  CATEGORY_PERSONAL: "Personal",
  CATEGORY_SOCIAL: "Social",
  CATEGORY_PROMOTIONS: "Promotions",
  CATEGORY_UPDATES: "Updates",
  CATEGORY_FORUMS: "Forums",
};
