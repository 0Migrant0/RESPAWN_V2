export function Logo({ small }: { small?: boolean }) {
  return (
    <span className={small ? 'logo small' : 'logo'}>
      <img src="/brand-logo.jpeg" alt="" />
      <span className="logo-type">
        <strong>RESPAWN</strong>
        <small>PlayStation &amp; Cafe</small>
      </span>
    </span>
  )
}
