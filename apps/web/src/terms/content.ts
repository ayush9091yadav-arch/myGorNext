import type { LegalDoc, PolicySection } from '../privacy/content';

/**
 * The public myGroNext terms of use (owner 03-12-2026), shown at https://my.gronext.in/terms. The
 * text is docs/legal/terms-of-use.en.md without the draft banner and the reviewers' notes; the
 * page is built like the privacy policy (LegalPage). `[[...]]` marks what only the owner or a
 * lawyer can fill in; they show highlighted. Inline marks: `**bold**`, `[[placeholder]]`,
 * `[text](href)`.
 */
const COMPANY = 'GroNext Future Private Limited';
const CIN = 'U72200GJ2004PTC043759';
const ADDRESS =
  'GroNext Corporate House, 31, Navjivan Industrial Society, Vesu Canal Road, near Unique Hospital, Udhana, Surat, Gujarat 395002, India';

export const TERMS: LegalDoc = {
  pageTitle: 'Terms of Use | myGroNext',
  title: 'myGroNext Terms of Use',
  effective: '[[effective date]]',
  lastUpdated: '3 December 2026',
  company: COMPANY,
  cin: CIN,
  address: ADDRESS,
  otherPage: { href: '/privacy', label: 'Privacy policy' },
  intro: [
    `These terms are an agreement between **GroNext Future Private Limited** (CIN U72200GJ2004PTC043759), ${ADDRESS} ("GroNext", "we", "us"), and:`,
    {
      list: [
        'the **store** (the business: proprietorship, partnership, LLP or company) that buys from GroNext and has asked for myGroNext logins, and',
        'each **person** who signs in to myGroNext for that store ("you").',
      ],
    },
    'By signing in, you agree to these terms for yourself and confirm that your store has authorised you to use myGroNext for it. If you do not agree, do not use myGroNext.',
    "These terms cover the myGroNext website (https://my.gronext.in) and the myGroNext app for Android and iPhone. They add to, and do not replace, the business terms between your store and GroNext (credit terms, price lists, scheme terms, invoices and any signed agreement). **If these terms and your store's business terms with GroNext differ, the business terms win.**",
  ],
  summaryTitle: 'In short',
  summary: [
    'myGroNext is for **business use only**, by stores that buy from GroNext and the people they authorise.',
    '**Keep your login code secret.** Anything done with your login counts as done by you for your store.',
    'An **order request** in myGroNext becomes an order only when GroNext confirms it.',
    'Prices, offers and schemes can change. **The invoice is final.**',
    "**GroNext's own accounts (SAP) are the official record.** myGroNext shows a copy of them.",
    "Don't misuse the app, copy our data, or share prices with outsiders.",
  ],
  sections: [
    {
      id: 'who-can-use-mygronext',
      title: 'Who can use myGroNext',
      blocks: [
        '**1.1** myGroNext is only for stores that have a business relationship with GroNext, and for adults (18 or older) whom such a store authorises.',
        "**1.2** GroNext staff create logins at your store's request. Nobody can sign themselves up.",
        "**1.3** Each login has a **role** (Owner, Accounts, Purchaser or Viewer) that decides what the person can see and do. Your store's Owner is responsible for asking GroNext to add, change or remove logins, and for telling us **at once** when someone leaves the store or loses their phone.",
        "**1.4** One person may have logins for more than one store. You must use each store's login only for that store.",
      ],
    },
    {
      id: 'your-login-and-its-security',
      title: 'Your login and its security',
      blocks: [
        '**2.1** You sign in with your mobile number and a one-time code that we send on WhatsApp. **Never share this code.** GroNext staff will never ask you for it.',
        "**2.2** Actions taken with your login, from your trusted devices, are treated as taken by you for your store. This includes order requests and changes to your store's details.",
        '**2.3** Keep your phone and WhatsApp secure (screen lock, WhatsApp two-step verification). Remove devices you no longer use from your device list.',
        "**2.4** We may ask you to sign in again, confirm a new device, or block a login to protect your store's account. New sign-ins are accepted from India only. A device you already trust keeps working when you travel.",
        '**2.5** If you think someone else has used your login, tell us at once (section 14).',
      ],
    },
    {
      id: 'what-mygronext-shows',
      title: 'What myGroNext shows',
      blocks: [
        '**3.1 Products and prices.** Prices shown are for your store, include GST unless marked otherwise, and can change at any time without notice. A price shown is not an offer to sell at that price. If a price is shown wrongly (for example a typing or system error), GroNext is not bound by it.',
        '**3.2 Stock.** myGroNext does not promise that a product is in stock or will be delivered by a particular date.',
        "**3.3 Your store's account.** Outstanding and overdue amounts, invoices (IN), credit notes (CN), payments and deliveries come from GroNext's accounting system (SAP) and our internal sales system. They may be a few hours behind. **If myGroNext and GroNext's official records or the documents we issue differ, the official records and documents win.** Tell us about any difference you find.",
        "**3.4 Product information** (photos, specifications, warranty) comes from the brands and is for guidance. The brand's own warranty terms apply. Pictures may differ from the actual product.",
      ],
    },
    {
      id: 'order-requests',
      title: 'Order requests',
      blocks: [
        '**4.1** An order you place in myGroNext is an **order request**. It becomes an order only when GroNext accepts it and creates a sales order. Until then, GroNext may accept it in full or in part, change it with your agreement, or decline it (for example for price, stock, credit limit or overdue payments).',
        "**4.2** The final price, quantity, taxes and delivery terms are those on GroNext's invoice.",
        '**4.3** Delivery or self-pickup follows the arrangement agreed for your store. Pickups need the details GroNext asks for (for example the name and ID of the person collecting).',
        "**4.4** You can cancel an order request only until GroNext has accepted it. After that, cancellations and returns follow GroNext's normal process and policy.",
      ],
    },
    {
      id: 'payments',
      title: 'Payments',
      blocks: [
        "**5.1** myGroNext does not take card or online payments. It shows **where your store pays GroNext**: your store's virtual bank account and/or UPI ID. Pay only to the details shown in myGroNext or on GroNext's invoice.",
        '**5.2 GroNext will never ask you to pay to a personal account, or to new bank details sent only by WhatsApp, SMS or phone.** If anyone does, do not pay; call GroNext first.',
        "**5.3** A payment counts when GroNext receives it and records it in its accounts. Credit terms, interest on late payment and cheque rules are as agreed in your store's business terms.",
      ],
    },
    {
      id: 'schemes-and-brand-offers',
      title: 'Schemes and brand offers',
      blocks: [
        '**6.1 GroNext schemes** (slabs, targets, free pieces, gifts, price support and similar) follow the terms of each scheme as published by GroNext. myGroNext shows your progress as a guide; the final benefit is what GroNext calculates and confirms, usually by credit note, after the scheme closes and the conditions (including payment and returns) are checked.',
        "**6.2 Brand offers** come from the brands (for example bank cashback, EMI or exchange offers for end customers). The brand's own terms apply, and the brand may change or withdraw an offer at any time. GroNext passes them on for information and is not responsible for a brand's offer.",
        '**6.3** GroNext may correct, change or withdraw a scheme or offer shown in myGroNext, for example if it was shown in error.',
      ],
    },
    {
      id: 'documents',
      title: 'Documents',
      blocks: [
        'Copies of invoices, credit notes and other documents you download from myGroNext are for your records. The originals and e-invoices issued by GroNext are the legal documents.',
      ],
    },
    {
      id: 'notifications',
      title: 'Notifications',
      blocks: [
        "We send login codes, security alerts and service messages (for example order updates, payment reminders, scheme and offer news) on WhatsApp, by email and as app notifications. You can turn off app notifications in your phone's settings. Login codes and security alerts cannot be turned off, because they protect your account.",
      ],
    },
    {
      id: 'what-you-must-not-do',
      title: 'What you must not do',
      blocks: [
        'You must not:',
        {
          list: [
            "use myGroNext for anything other than your store's business with GroNext;",
            'share your login code, or let anyone else use your login;',
            "share GroNext's prices, schemes or other confidential information with anyone outside your store, except as needed to sell to your own customers;",
            'copy, scrape, download in bulk, or use automated tools on myGroNext, except the downloads it offers;',
            "try to get into another store's data, test or break our security, or interfere with the service;",
            'upload anything false, unlawful, harmful or that you do not have the right to share;',
            'take screenshots or recordings of protected screens to share outside your store.',
          ],
        },
      ],
    },
    {
      id: 'confidentiality-and-our-rights',
      title: 'Confidentiality and our rights',
      blocks: [
        '**10.1** Prices, schemes, offers and account details in myGroNext are confidential between GroNext and your store.',
        '**10.2** myGroNext, its design and its software belong to GroNext. Brand names, logos and product content belong to their owners. You may use myGroNext only as these terms allow.',
      ],
    },
    {
      id: 'availability-and-changes',
      title: 'Availability and changes',
      blocks: [
        '**11.1** We work to keep myGroNext available, but we do not promise that it will always be available, error-free or uninterrupted. We may pause it for maintenance or security.',
        '**11.2** If myGroNext is not available, you can still order, pay and get your documents through your GroNext salesperson or office as before.',
        "**11.3** We may change, add or remove features. The app updates itself from GroNext's own server.",
      ],
    },
    {
      id: 'responsibility',
      title: 'Responsibility',
      blocks: [
        '**12.1** myGroNext is provided "as is", as a convenience for doing business with GroNext.',
        '**12.2** To the extent the law allows, GroNext is not responsible for indirect losses (such as loss of profit or business) arising from your use of myGroNext, or from it being unavailable or showing information that is out of date. [[LAWYER: confirm the limitation wording and any cap]]',
        '**12.3** Nothing in these terms limits responsibility that the law does not allow to be limited.',
        "**12.4** Your store is responsible for its people's use of myGroNext and for any loss caused by misuse of its logins that results from not keeping the login code or devices secure, or from not telling GroNext in time that someone has left.",
      ],
    },
    {
      id: 'suspension-and-ending',
      title: 'Suspension and ending',
      blocks: [
        "**13.1** GroNext may suspend or end a login, or a store's access to myGroNext, at any time, for example: if these terms are broken, for security reasons, if the business relationship ends, or if payments are seriously overdue.",
        '**13.2** Your store can ask GroNext to remove any of its logins at any time. You can ask to delete your own account from the account menu or through the contact in section 14.',
        "**13.3** Ending access to myGroNext does not end your store's business with GroNext or any amount owed. What happens to data is explained in the privacy policy ([my.gronext.in/privacy](/privacy)).",
      ],
    },
    {
      id: 'contact-and-grievances',
      title: 'Contact and grievances',
      blocks: [
        'For questions, problems or grievances about myGroNext:',
        {
          list: [
            'Name: **Kashinath Tiwari** (Grievance Officer)',
            `Company: ${COMPANY}, ${ADDRESS}`,
            'E-mail: kashinath.t@gronext.in',
            'Phone: 93277 89151 (Monday to Friday, 11 am to 5 pm)',
          ],
        },
        'For orders, prices and payments, your GroNext salesperson remains your first contact. You can also use **Report a problem** in the app.',
      ],
    },
    {
      id: 'privacy',
      title: 'Privacy',
      blocks: [
        'How we use personal data is explained in the myGroNext privacy policy: [my.gronext.in/privacy](/privacy).',
      ],
    },
    {
      id: 'changes-to-these-terms',
      title: 'Changes to these terms',
      blocks: [
        'We may update these terms. If a change matters, we will show the new version when you next sign in. Continuing to use myGroNext after that means you accept it.',
      ],
    },
    {
      id: 'law-and-courts',
      title: 'Law and courts',
      blocks: [
        "These terms are governed by the laws of India. The courts at **Surat, Gujarat** have exclusive jurisdiction. [[LAWYER: confirm; align with the jurisdiction clause on GroNext's invoices]]",
      ],
    },
    {
      id: 'language',
      title: 'Language',
      blocks: [
        'These terms are in English. If they are translated into Gujarati or Hindi, the English version applies where the versions differ.',
        '---',
      ],
    },
  ] as PolicySection[],
};
