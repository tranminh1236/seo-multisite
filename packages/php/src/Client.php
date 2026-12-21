<?php
namespace OpenSeo;
final class Client {
    public function __construct(private string $baseUrl, private string $site, private string $token) {}
    private function request(string $suffix, string $method = 'GET', ?array $body = null, ?string $key = null): array {
        $url = rtrim($this->baseUrl, '/') . '/api/sdk/posts/' . rawurlencode($this->site) . $suffix;
        $curl = curl_init($url);
        $headers = ['Authorization: Bearer ' . $this->token, 'Accept: application/json'];
        if ($body !== null) { $headers[] = 'Content-Type: application/json'; $headers[] = 'Idempotency-Key: ' . $key; }
        curl_setopt_array($curl, [CURLOPT_CUSTOMREQUEST=>$method,CURLOPT_HTTPHEADER=>$headers,CURLOPT_RETURNTRANSFER=>true,CURLOPT_FOLLOWLOCATION=>false,CURLOPT_TIMEOUT=>10]);
        if ($body !== null) curl_setopt($curl,CURLOPT_POSTFIELDS,json_encode($body,JSON_THROW_ON_ERROR));
        $raw = curl_exec($curl);
        if ($raw === false) throw new \RuntimeException(curl_error($curl));
        $status = curl_getinfo($curl,CURLINFO_RESPONSE_CODE);
        $data = json_decode($raw,true,512,JSON_THROW_ON_ERROR);
        if ($status < 200 || $status >= 300) throw new \RuntimeException($data['error'] ?? "HTTP $status",$status);
        return $data;
    }
    public function createDraft(array $article, string $idempotencyKey): array { return $this->request('', 'POST', $article, $idempotencyKey); }
    public function getPost(int $id): array { return $this->request('/' . $id); }
}
