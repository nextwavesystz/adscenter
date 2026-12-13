<?php
header('Content-Type: application/json; charset=utf-8');

$allowedPaths = [
    '/checkout/create-order-minimal' => 'POST',
    '/checkout/wallet-payment' => 'POST',
    '/checkout/order-status' => 'GET',
    '/nuntio/sms/send' => 'POST',
];

$path = $_GET['path'] ?? ($_SERVER['PATH_INFO'] ?? '');

if (($_SERVER['REQUEST_METHOD'] ?? '') === 'GET' && isset($_GET['ping']) && $path === '') {
    $relayOutboundIp = null;
    if (isset($_GET['check_ip'])) {
        $ipEndpoints = [
            'https://api.ipify.org',
            'https://ipv4.icanhazip.com',
        ];
        foreach ($ipEndpoints as $ipUrl) {
            $ipCh = curl_init($ipUrl);
            curl_setopt($ipCh, CURLOPT_RETURNTRANSFER, true);
            curl_setopt($ipCh, CURLOPT_CONNECTTIMEOUT, 3);
            curl_setopt($ipCh, CURLOPT_TIMEOUT, 4);
            curl_setopt($ipCh, CURLOPT_IPRESOLVE, CURL_IPRESOLVE_V4);
            curl_setopt($ipCh, CURLOPT_USERAGENT, 'AdsCenter-Selcom-Relay/1.0');
            $ipRaw = curl_exec($ipCh);
            curl_close($ipCh);
            if (is_string($ipRaw)) {
                $trimmed = trim($ipRaw);
                if (filter_var($trimmed, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4)) {
                    $relayOutboundIp = $trimmed;
                    break;
                }
            }
        }
        if ($relayOutboundIp === null && !empty($_SERVER['SERVER_ADDR']) && filter_var($_SERVER['SERVER_ADDR'], FILTER_FLAG_IPV4)) {
            $relayOutboundIp = $_SERVER['SERVER_ADDR'];
        }
    }
    echo json_encode([
        'ok' => true,
        'relay' => 'ready',
        'nuntio' => true,
        'php' => PHP_VERSION,
        'outboundIp' => $relayOutboundIp,
    ]);
    exit;
}

if (!isset($allowedPaths[$path])) {
    http_response_code(400);
    echo json_encode(['error' => 'Invalid endpoint path']);
    exit;
}

$expectedMethod = $allowedPaths[$path];
if (($_SERVER['REQUEST_METHOD'] ?? '') !== $expectedMethod) {
    http_response_code(405);
    echo json_encode(['error' => 'Method not allowed']);
    exit;
}

$headersIn = function_exists('getallheaders') ? array_change_key_case(getallheaders(), CASE_LOWER) : [];

if ($path === '/nuntio/sms/send') {
    $apiKey = $headersIn['x-api-key'] ?? ($_SERVER['HTTP_X_API_KEY'] ?? '');
    $apiSecret = $headersIn['x-api-secret'] ?? ($_SERVER['HTTP_X_API_SECRET'] ?? '');

    if ($apiKey === '' || $apiSecret === '') {
        http_response_code(401);
        echo json_encode(['success' => false, 'error' => 'Missing Nuntio API headers']);
        exit;
    }

    $rawBody = file_get_contents('php://input');
    $ch = curl_init('https://nuntio.africa/api/v1/sms/send');
    curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
    curl_setopt($ch, CURLOPT_CONNECTTIMEOUT, 5);
    curl_setopt($ch, CURLOPT_TIMEOUT, 20);
    curl_setopt($ch, CURLOPT_POST, true);
    curl_setopt($ch, CURLOPT_POSTFIELDS, $rawBody ?: '{}');
    curl_setopt($ch, CURLOPT_USERAGENT, 'AdsCenter-SMS-Relay/1.0');
    curl_setopt($ch, CURLOPT_HTTPHEADER, [
        'Content-Type: application/json',
        'Accept: application/json',
        'X-API-Key: ' . $apiKey,
        'X-API-Secret: ' . $apiSecret,
    ]);

    $responseBody = curl_exec($ch);
    $httpCode = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $curlErr = curl_error($ch);
    curl_close($ch);

    if ($responseBody === false) {
        http_response_code(502);
        echo json_encode(['success' => false, 'error' => 'Relay connection failed', 'detail' => $curlErr]);
        exit;
    }

    http_response_code($httpCode > 0 ? $httpCode : 502);
    echo $responseBody;
    exit;
}

$auth = $headersIn['x-selcom-authorization']
    ?? $headersIn['authorization']
    ?? $_SERVER['HTTP_X_SELCOM_AUTHORIZATION']
    ?? $_SERVER['HTTP_AUTHORIZATION']
    ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION']
    ?? '';
$digest = $headersIn['digest'] ?? ($_SERVER['HTTP_DIGEST'] ?? '');
$digestMethod = $headersIn['digest-method'] ?? ($_SERVER['HTTP_DIGEST_METHOD'] ?? 'HS256');
$timestamp = $headersIn['timestamp'] ?? ($_SERVER['HTTP_TIMESTAMP'] ?? '');
$signedFields = $headersIn['signed-fields'] ?? ($_SERVER['HTTP_SIGNED_FIELDS'] ?? '');

if (strpos($auth, 'SELCOM ') !== 0 || $digest === '' || $timestamp === '' || $signedFields === '') {
    http_response_code(401);
    echo json_encode(['error' => 'Missing signed payment headers']);
    exit;
}

$targetUrl = 'https://apigw.selcommobile.com/v1' . $path;
if ($path === '/checkout/order-status') {
    $orderId = $_GET['order_id'] ?? '';
    if (!preg_match('/^[A-Za-z0-9_-]{6,64}$/', $orderId)) {
        http_response_code(400);
        echo json_encode(['error' => 'Invalid order_id']);
        exit;
    }
    $targetUrl .= '?order_id=' . rawurlencode($orderId);
}

$ch = curl_init($targetUrl);
$forwardHeaders = [
    'Content-Type: application/json',
    'Accept: application/json',
    'Authorization: ' . $auth,
    'Digest-Method: ' . $digestMethod,
    'Digest: ' . $digest,
    'Timestamp: ' . $timestamp,
    'Signed-Fields: ' . $signedFields,
];

curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
curl_setopt($ch, CURLOPT_CONNECTTIMEOUT, 5);
curl_setopt($ch, CURLOPT_TIMEOUT, 25);
curl_setopt($ch, CURLOPT_IPRESOLVE, CURL_IPRESOLVE_V4);
curl_setopt($ch, CURLOPT_HTTPHEADER, $forwardHeaders);
curl_setopt($ch, CURLOPT_USERAGENT, 'AdsCenter-Selcom-Relay/1.0');

if ($expectedMethod === 'POST') {
    $rawBody = file_get_contents('php://input');
    curl_setopt($ch, CURLOPT_POST, true);
    curl_setopt($ch, CURLOPT_POSTFIELDS, $rawBody ?: '{}');
}

$responseBody = curl_exec($ch);
$httpCode = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
$curlErr = curl_error($ch);
curl_close($ch);

if ($responseBody === false) {
    http_response_code(502);
    echo json_encode(['error' => 'Relay connection failed', 'detail' => $curlErr]);
    exit;
}

http_response_code($httpCode > 0 ? $httpCode : 502);
echo $responseBody;
