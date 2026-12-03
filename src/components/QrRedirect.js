import React, { useEffect } from 'react';
import { Link, useParams } from 'react-router-dom';
import { apiUrl } from '../lib/api';

// Hosts that serve only static files hand QR scans on to the API host, which logs and redirects.
const QrRedirect = ({ go = (url) => window.location.replace(url) }) => {
  const { slug } = useParams();
  const target = apiUrl(`/q/${encodeURIComponent(slug)}`);
  const remote = /^https?:\/\//.test(target);

  useEffect(() => {
    if (remote) go(target);
  }, [remote, target]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <p>
      {remote ? 'Redirecting… ' : 'This link is unavailable right now. '}
      <Link to="/">Go to the home page</Link>
    </p>
  );
};

export default QrRedirect;
