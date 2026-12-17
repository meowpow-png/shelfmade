import { type ReactNode } from 'react'

// Shared with good-dog-mom, for a multi-book CSS fixture
import '../../components/insight.css'

interface SidebarProps {
  children: ReactNode
  title: string
}

export function Sidebar({ children, title }: SidebarProps) {
  return (
    <aside className="sidebar">
      <p className="sidebar-title">{title}</p>
      {children}
    </aside>
  )
}
