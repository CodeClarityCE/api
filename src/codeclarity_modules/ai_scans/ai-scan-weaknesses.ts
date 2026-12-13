// OWASP Top 10 2021 category names, by id.
const OWASP: Record<string, string> = {
  A01: "A01: Broken Access Control",
  A02: "A02: Cryptographic Failures",
  A03: "A03: Injection",
  A04: "A04: Insecure Design",
  A05: "A05: Security Misconfiguration",
  A07: "A07: Identification and Authentication Failures",
  A08: "A08: Software and Data Integrity Failures",
  A09: "A09: Security Logging and Monitoring Failures",
  A10: "A10: Server-Side Request Forgery",
};

// Weaknesses an AI scan of a web project reports most, with their OWASP category.
const WEAKNESSES: Record<string, [name: string, owasp: string | null]> = {
  "22": [
    "Improper Limitation of a Pathname to a Restricted Directory ('Path Traversal')",
    "A01",
  ],
  "23": ["Relative Path Traversal", "A01"],
  "78": [
    "Improper Neutralization of Special Elements used in an OS Command ('OS Command Injection')",
    "A03",
  ],
  "79": [
    "Improper Neutralization of Input During Web Page Generation ('Cross-site Scripting')",
    "A03",
  ],
  "89": [
    "Improper Neutralization of Special Elements used in an SQL Command ('SQL Injection')",
    "A03",
  ],
  "90": [
    "Improper Neutralization of Special Elements used in an LDAP Query ('LDAP Injection')",
    "A03",
  ],
  "94": ["Improper Control of Generation of Code ('Code Injection')", "A03"],
  "95": [
    "Improper Neutralization of Directives in Dynamically Evaluated Code ('Eval Injection')",
    "A03",
  ],
  "113": [
    "Improper Neutralization of CRLF Sequences in HTTP Headers ('HTTP Request/Response Splitting')",
    "A03",
  ],
  "117": ["Improper Output Neutralization for Logs", "A09"],
  "200": ["Exposure of Sensitive Information to an Unauthorized Actor", "A01"],
  "209": [
    "Generation of Error Message Containing Sensitive Information",
    "A04",
  ],
  "284": ["Improper Access Control", "A01"],
  "285": ["Improper Authorization", "A01"],
  "287": ["Improper Authentication", "A07"],
  "306": ["Missing Authentication for Critical Function", "A07"],
  "327": ["Use of a Broken or Risky Cryptographic Algorithm", "A02"],
  "328": ["Use of Weak Hash", "A02"],
  "330": ["Use of Insufficiently Random Values", "A02"],
  "347": ["Improper Verification of Cryptographic Signature", "A02"],
  "352": ["Cross-Site Request Forgery (CSRF)", "A01"],
  "384": ["Session Fixation", "A07"],
  "400": ["Uncontrolled Resource Consumption", null],
  "434": ["Unrestricted Upload of File with Dangerous Type", "A04"],
  "502": ["Deserialization of Untrusted Data", "A08"],
  "601": ["URL Redirection to Untrusted Site ('Open Redirect')", "A01"],
  "611": ["Improper Restriction of XML External Entity Reference", "A05"],
  "614": [
    "Sensitive Cookie in HTTPS Session Without 'Secure' Attribute",
    "A05",
  ],
  "639": ["Authorization Bypass Through User-Controlled Key", "A01"],
  "643": [
    "Improper Neutralization of Data within XPath Expressions ('XPath Injection')",
    "A03",
  ],
  "798": ["Use of Hard-coded Credentials", "A07"],
  "862": ["Missing Authorization", "A01"],
  "863": ["Incorrect Authorization", "A01"],
  "915": [
    "Improperly Controlled Modification of Dynamically-Determined Object Attributes",
    "A08",
  ],
  "918": ["Server-Side Request Forgery (SSRF)", "A10"],
  "943": [
    "Improper Neutralization of Special Elements in Data Query Logic",
    "A03",
  ],
  "1004": ["Sensitive Cookie Without 'HttpOnly' Flag", "A05"],
  "1321": [
    "Improperly Controlled Modification of Object Prototype Attributes ('Prototype Pollution')",
    "A08",
  ],
  "1333": ["Inefficient Regular Expression Complexity", null],
};

/** The weakness name and OWASP category of a CWE id such as "CWE-89"; nulls when unknown. */
export function weaknessOf(cwe: string | null): {
  weakness: string | null;
  owasp: string | null;
} {
  const id = /^CWE-(\d+)$/i.exec(cwe ?? "")?.[1];
  const known = id ? WEAKNESSES[id] : undefined;
  if (!known) return { weakness: null, owasp: null };
  const [weakness, owasp] = known;
  return { weakness, owasp: owasp ? (OWASP[owasp] ?? null) : null };
}
