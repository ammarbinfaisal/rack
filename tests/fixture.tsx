import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { create } from 'zustand'
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import * as Dialog from '@radix-ui/react-dialog'
import { Slot } from '@radix-ui/react-slot'
const useStore = create<{ value: number }>(() => ({ value: 0 }))
const client = new QueryClient()
function Counter() {
  const [n, setN] = useState(0)
  return (
    <button id="counter" onClick={() => setN(n + 1)}>
      Count: {n}
    </button>
  )
}
function Store() {
  const value = useStore((s) => s.value)
  return (
    <button id="store" onClick={() => useStore.setState({ value: value + 1 })}>
      Store {value}
    </button>
  )
}
let calls = 0
function Query() {
  const { data } = useQuery({ queryKey: ['fixture'], queryFn: async () => ++calls })
  return (
    <button id="query" onClick={() => client.invalidateQueries({ queryKey: ['fixture'] })}>
      Query {data}
    </button>
  )
}
function App() {
  return (
    <main>
      <Counter />
      <Store />
      <QueryClientProvider client={client}>
        <Query />
      </QueryClientProvider>
      <Slot className="slot">
        <button id="child">Child</button>
      </Slot>
      <Dialog.Root>
        <Dialog.Trigger asChild>
          <button id="trigger">Open</button>
        </Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay />
          <Dialog.Content>
            <Dialog.Title>Rack dialog</Dialog.Title>
            <Dialog.Description>Details</Dialog.Description>
            <Dialog.Close id="close">Close</Dialog.Close>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </main>
  )
}
createRoot(document.querySelector('#app')!).render(<App />)
