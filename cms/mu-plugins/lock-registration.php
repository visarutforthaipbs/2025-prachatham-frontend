<?php
/**
 * Plugin Name: Lock user registration
 * Description: Keeps public sign-up closed no matter what Settings → General says.
 *              8,315 spam "BINANCE … EURO" accounts were created in Jul 2025 while it was open
 *              (deleted 2026-12-17). Covers wp-login.php?action=register, wp-signup.php,
 *              WPGraphQL registerUser and anything else that reads users_can_register.
 * Author: prachatham-web (owner OK 2026-12-17)
 *
 * To allow sign-ups again you must delete this file; flipping the checkbox is not enough.
 */

defined( 'ABSPATH' ) || exit;

// Every read of the option returns 0, so the admin checkbox has no effect.
add_filter( 'pre_option_users_can_register', '__return_zero' );

// Belt and braces: never hand out a role above subscriber on self sign-up.
add_filter( 'pre_option_default_role', static function () {
	return 'subscriber';
} );
