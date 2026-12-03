<?php
/**
 * Template for the public host's private key file used by relay.php.
 *
 * Copy this file to /home/<account>/resume-secrets.php (two folders above relay.php, OUTSIDE
 * public_html), fill in the two values there, and set its permissions to 600.
 * Never put values in this copy: it is public and committed to the repository.
 */
return [
    'WEATHER_API_KEY' => '',    // Visual Crossing API key
    'TMDB_ACCESS_TOKEN' => '',  // TMDB "API Read Access Token"
];
