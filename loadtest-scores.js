import http from 'k6/http';
import { check, sleep } from 'k6';

const baseUrl = __ENV.BASE_URL;
if (!baseUrl) {
  throw new Error('Set BASE_URL to the deployed site URL');
}

export const options = {
  stages: [
    { duration: '1m', target: 20 },
    { duration: '2m', target: 100 },
    { duration: '1m', target: 100 },
    { duration: '1m', target: 0 },
  ],
  thresholds: {
    http_req_duration: ['p(95)<800'],
  },
};

export default function () {
  const response = http.get(`${baseUrl.replace(/\/$/, '')}/api/scores`);
  check(response, {
    'GET /api/scores returns 200': (res) => res.status === 200,
  });
  sleep(1);
}
