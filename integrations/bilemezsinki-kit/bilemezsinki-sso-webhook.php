<?php
/**
 * Bilemezsinki 2.0 — PHP Tek-Tik SSO ve Kupon Webhook Entegrasyon Kiti
 *
 * Hicbir harici kutuphane gerektirmez (saf PHP 7.4+).
 * SSO_SECRET ve WEBHOOK_SECRET degerlerini kod icinde degil,
 * sunucu ortam degiskeninde (.env) tutun.
 */

function bs_create_sso_url(
    string $v2BaseUrl,
    string $ssoSecret,
    string $externalUserId,
    string $username,
    string $email = '',
    string $nextPath = '/'
): string {
    $extId = preg_replace('/[^a-zA-Z0-9_-]/', '', trim($externalUserId));
    $cleanUser = mb_substr(trim($username), 0, 28, 'UTF-8');
    $cleanEmail = strtolower(trim($email));
    $ts = time();

    // authService.js -> signBilemezsinkiSsoPayload ile birebir ayni canonical string
    $canonical = $extId . ':' . $cleanUser . ':' . $cleanEmail . ':' . $ts;
    $sig = hash_hmac('sha256', $canonical, $ssoSecret);

    $safeNext = (strpos($nextPath, '/') === 0 && strpos($nextPath, '//') !== 0) ? $nextPath : '/';
    $params = http_build_query([
        'uid' => $extId,
        'user' => $cleanUser,
        'email' => $cleanEmail,
        'ts' => $ts,
        'sig' => $sig,
        'next' => $safeNext,
    ]);

    return rtrim($v2BaseUrl, '/') . '/sso/bilemezsinki?' . $params;
}

function bs_send_coupon_settled_webhook(
    string $v2BaseUrl,
    string $webhookSecret,
    array $payload
): array {
    $rawJson = json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    if ($rawJson === false) {
        return ['ok' => false, 'status' => 0, 'error' => 'JSON kodlama hatasi'];
    }

    $sig = hash_hmac('sha256', $rawJson, $webhookSecret);
    $url = rtrim($v2BaseUrl, '/') . '/api/webhook/coupon-settled';

    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_POST => true,
        CURLOPT_POSTFIELDS => $rawJson,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 10,
        CURLOPT_HTTPHEADER => [
            'Content-Type: application/json',
            'X-Bilemezsinki-Signature: ' . $sig,
        ],
    ]);

    $body = curl_exec($ch);
    $status = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $err = curl_error($ch);
    curl_close($ch);

    if ($body === false) {
        return ['ok' => false, 'status' => $status, 'error' => $err];
    }

    return [
        'ok' => $status >= 200 && $status < 300,
        'status' => $status,
        'body' => json_decode($body, true) ?? $body,
    ];
}
