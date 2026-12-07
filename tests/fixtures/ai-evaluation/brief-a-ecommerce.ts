import type { EvaluationBriefFixture } from "./types";

export const BRIEF_A_ECOMMERCE: EvaluationBriefFixture = Object.freeze({
  briefId: "brief-a-ecommerce",
  projectName: "Northstar Goods Online Store",
  briefTitle: "Brief A — E-commerce Website",
  sourceLabel: "Client E-commerce Discovery Email",
  sourceType: "email",
  sourceText: [
    "Hi team,",
    "",
    "We want to build an e-commerce website for our retail catalog. Customers must be able to register an account using an email address and password and log in to manage their profile.",
    "On the storefront, shoppers need to browse products by category and search the catalog by product name or keyword.",
    "Shoppers should be able to add items to a shopping cart, update item quantities, and remove items before checking out.",
    "Customers must complete online payment during checkout before an order is confirmed, although we have not chosen an online payment provider yet.",
    "Logged-in customers need an order history page showing their past orders and current order statuses.",
    "Store administrators also need an admin product management screen to create new products, edit existing listings, and archive discontinued items.",
    "For delivery, we want fast shipping and reasonable delivery options depending on the order, though we still need to work out delivery rules and regions later.",
    "",
    "Thanks,",
    "Maya",
  ].join("\n"),
  expectedSignals: Object.freeze({
    explicitFunctionalItems: [
      "Customer registration and email/password login",
      "Category browsing and keyword product search",
      "Shopping cart add, quantity update, and item removal",
      "Online payment at checkout before order confirmation",
      "Customer order history and status view",
      "Admin product management (create, edit, archive)",
    ],
    intentionalAmbiguities: [
      "Ambiguous delivery requirement ('fast shipping and reasonable delivery options', delivery rules and regions not yet worked out)",
    ],
    unspecifiedDecisions: [
      "Online payment provider selection",
    ],
  }),
});
