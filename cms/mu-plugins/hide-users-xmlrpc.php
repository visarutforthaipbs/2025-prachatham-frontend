<?php
/**
 * Plugin Name: Hide users + disable XML-RPC
 * Description: Stops anonymous visitors from listing CMS accounts (login names help password
 *              guessing) and turns off xmlrpc.php (the usual brute-force / pingback-DDoS door).
 *              www never reads WordPress users: author names come from the ACF field
 *              `authornamepost`. Logged-in editors keep full access (block editor needs /users).
 * Author: prachatham-web (owner OK 2026-12-17)
 */

defined( 'ABSPATH' ) || exit;

// ---- XML-RPC: answer 403 before WordPress handles any method ----------------------------
if ( defined( 'XMLRPC_REQUEST' ) && XMLRPC_REQUEST ) {
	status_header( 403 );
	header( 'Content-Type: text/plain; charset=utf-8' );
	exit( 'XML-RPC is disabled.' );
}
add_filter( 'xmlrpc_enabled', '__return_false' );
add_filter( 'pings_open', '__return_false', 99 );
add_filter( 'wp_headers', static function ( $headers ) {
	unset( $headers['X-Pingback'] );
	return $headers;
} );

// ---- REST: /wp/v2/users only for logged-in users who can list or edit posts -------------
add_filter( 'rest_endpoints', static function ( $endpoints ) {
	if ( is_user_logged_in() && current_user_can( 'edit_posts' ) ) {
		return $endpoints;
	}
	foreach ( array_keys( $endpoints ) as $route ) {
		if ( 0 === strpos( $route, '/wp/v2/users' ) ) {
			unset( $endpoints[ $route ] );
		}
	}
	return $endpoints;
} );

// ---- WPGraphQL: no anonymous user listing -----------------------------------------------
add_filter( 'graphql_connection_query_args', static function ( $args, $resolver ) {
	if ( $resolver instanceof \WPGraphQL\Data\Connection\UserConnectionResolver
		&& ! ( is_user_logged_in() && current_user_can( 'edit_posts' ) ) ) {
		$args['include'] = [ 0 ]; // matches nobody
	}
	return $args;
}, 10, 2 );

// ---- oEmbed: don't leak author name/URL in embed JSON -----------------------------------
add_filter( 'oembed_response_data', static function ( $data ) {
	unset( $data['author_name'], $data['author_url'] );
	return $data;
} );
