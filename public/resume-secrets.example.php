<?php
/**
 * Template for the public host's private key file used by relay.php.
 *
 * Copy this file to /home/<account>/resume-secrets.php (two folders above relay.php, OUTSIDE
 * public_html), fill in the two values there, and set its permissions to 600.
 * Never put values in this copy: it is public and committed to the repository.
 * The mail settings are the same ones the server backend uses.
 */
return [
    'WEATHER_API_KEY' => '',    // Visual Crossing API key
    'TMDB_ACCESS_TOKEN' => '',  // TMDB "API Read Access Token"
    'RECAPTCHA_SECRET_KEY' => '', // Google reCAPTCHA v2 secret key
    'SMTP_HOST' => '',          // mail server name
    'SMTP_PORT' => '465',       // 465 (TLS) or 587 (STARTTLS)
    'SMTP_USER' => '',          // mail account used to send
    'SMTP_PASS' => '',          // that account's password
    'CONTACT_RECIPIENT' => '',  // where contact messages arrive
];
