/** The result of an admin action from `useAction`: a status on success, an alert on failure. */
export default function ActionMessage({ message, className = '' }) {
  if (!message) return null
  const success = message.type === 'success'
  return (
    <span
      role={success ? 'status' : 'alert'}
      className={`text-sm ${success ? 'text-green-700 dark:text-green-400' : 'text-red-600 dark:text-red-400'}${className ? ` ${className}` : ''}`}
    >
      {message.text}
    </span>
  )
}
