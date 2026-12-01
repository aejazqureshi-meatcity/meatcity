export const MEATCITY_CONFIG = {
  brandName: 'MeatCity',
  tagline: 'Meat that matters.',
  hubAddress: 'Sector 20, Turbhe, Navi Mumbai',
  supportWhatsappDigits: '917977630912',
  supportWhatsappLocal: '7977630912',
  supportWhatsappDisplay: '+91 7977630912',
  catalogueUrl: 'https://www.meatcity.in/login?redirect=/',
  adminUrl: 'https://www.meatcity.in/admin',
  defaultB2BCreditLimit: 2500,
  lowCreditThresholdRatio: 0.20, // 20% = ₹500 on ₹2,500 limit
} as const;

/**
 * Customer-facing WhatsApp URL for contacting MeatCity Onboarding Support (+91 7977630912).
 * Distinct from admin-to-customer Click-to-Chat URLs, which MUST use the customer's registered phone.
 */
export function buildOnboardingSupportWhatsAppUrl(params?: {
  businessName?: string;
  referenceId?: string;
}): string {
  const details: string[] = [];
  if (params?.businessName?.trim()) {
    details.push(`Business Name: ${params.businessName.trim()}`);
  }
  if (params?.referenceId?.trim()) {
    details.push(`Application Ref: ${params.referenceId.trim().slice(0, 8).toUpperCase()}`);
  }

  const extraSection = details.length > 0 ? `\n\n${details.join('\n')}` : '';

  const message =
    `Hello MeatCity Team!\n\n` +
    `I have registered for a B2B wholesale account and would like assistance regarding my application status.${extraSection}\n\n` +
    `Thank you.`;

  return `https://wa.me/${MEATCITY_CONFIG.supportWhatsappDigits}?text=${encodeURIComponent(message)}`;
}
